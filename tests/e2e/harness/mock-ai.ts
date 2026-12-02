import http from 'node:http';

export interface MockAiServer {
  url: string;
  port: number;
  stats: {
    requests: number;
    chatRequests: number;
    streamRequests: number;
  };
  close: () => Promise<void>;
}

interface ChatMessage {
  role: string;
  content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
}

interface ChatCompletionPayload {
  model?: string;
  stream?: boolean;
  messages?: ChatMessage[];
  response_format?: {
    type?: string;
    json_schema?: { name?: string };
  };
}

function extractText(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => part.text ?? '')
      .join('\n');
  }
  return '';
}

function parseChunksFromPrompt(prompt: string): Array<{ id: string; content: string }> {
  const docMatch = prompt.match(/<document>\s*([\s\S]*?)\s*<\/document>/i);
  const body = docMatch ? docMatch[1] : prompt;
  const chunks: Array<{ id: string; content: string }> = [];
  const regex = /\[Chunk\s+([0-9a-f-]{36})\]\s*\n([\s\S]*?)(?=\n\n\[Chunk\s+[0-9a-f-]{36}\]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    chunks.push({ id: match[1], content: match[2].trim() });
  }
  return chunks;
}

function pickQuote(chunkContent: string): string {
  const lines = chunkContent
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length >= 6);
  if (lines.length > 0) {
    return lines[0].slice(0, 120).trim();
  }
  const trimmed = chunkContent.trim();
  return trimmed.slice(0, Math.min(120, trimmed.length)) || 'Tài liệu';
}

interface PlanItem {
  slot: number;
  type: 'single' | 'multiple' | 'boolean' | 'short' | 'fill';
  difficulty?: 'recognition' | 'comprehension' | 'application';
  original?: {
    stem?: string;
    options?: string[];
    type?: string;
    booleanStatements?: { letter: string; text: string }[];
    documentAnswer?: {
      indices?: number[];
      acceptedAnswers?: string[];
      quote?: string;
    };
  };
}

function buildQuizJson(userPrompt: string): string {
  const chunks = parseChunksFromPrompt(userPrompt);
  const fallbackChunk = chunks[0] ?? {
    id: '00000000-0000-4000-8000-000000000001',
    content: 'Nội dung học tập mẫu',
  };

  let plan: PlanItem[] = [{ slot: 0, type: 'single', difficulty: 'comprehension' }];
  const planLineMatch = userPrompt.match(/Kế hoạch:\s*(\[[\s\S]*?\])\s*\n<document>/);
  if (planLineMatch) {
    try {
      const parsed = JSON.parse(planLineMatch[1]);
      if (Array.isArray(parsed) && parsed.length > 0) {
        plan = parsed as PlanItem[];
      }
    } catch {
      // Keep default plan
    }
  }

  const questions = plan.map((item, idx) => {
    const chunk = chunks[idx % Math.max(1, chunks.length)] ?? fallbackChunk;
    const quote = pickQuote(chunk.content);
    const slot = typeof item.slot === 'number' ? item.slot : idx;
    const type = item.type ?? 'single';
    const difficulty = item.difficulty ?? 'comprehension';
    const isExtract = Boolean(item.original);

    const docAns = item.original?.documentAnswer;
    let correctIndices: number[] = [];
    let acceptedAnswers: string[] = [];

    if (docAns && Array.isArray(docAns.indices)) {
      correctIndices = docAns.indices;
      acceptedAnswers = Array.isArray(docAns.acceptedAnswers) ? docAns.acceptedAnswers : [];
    } else if (type === 'boolean' && item.original?.booleanStatements?.length) {
      correctIndices = item.original.booleanStatements.map((_, statementIndex) => statementIndex * 2);
      acceptedAnswers = [];
    } else if (type === 'single' || type === 'boolean') {
      correctIndices = [0];
      acceptedAnswers = [];
    } else if (type === 'multiple') {
      correctIndices = [0, 1];
      acceptedAnswers = [];
    } else {
      correctIndices = [];
      acceptedAnswers = ['Đáp án chuẩn'];
    }

    const base = {
      slot,
      correctIndices,
      acceptedAnswers,
      solution: {
        conclusion: `Đáp án cho câu hỏi vị trí ${slot + 1} (${type}) được đối chiếu trực tiếp từ dữ liệu tài liệu.`,
        reasoning: [
          `Bước 1: Đọc kỹ nội dung trích đoạn "${quote.slice(0, 48)}" trong tài liệu để xác định dữ kiện nền tảng.`,
          `Bước 2: So sánh các phương án với ngữ cảnh đã nêu để loại trừ nhiễu và chốt kết quả đúng.`,
        ],
        pitfalls:
          'Cần chú ý đọc kỹ từ khóa phủ định, đơn vị đo lường và điều kiện biên của câu hỏi để tránh chọn nhầm.',
      },
      difficulty,
      topic: 'Kiến thức trọng tâm',
      sourceRefs: [{ chunkId: chunk.id, quote }],
    };

    if (isExtract) {
      return base;
    }

    let options: string[] = [];
    if (type === 'boolean') {
      options = ['Đúng', 'Sai'];
    } else if (type === 'single' || type === 'multiple') {
      options = [
        `Phương án đúng A (câu ${slot + 1})`,
        `Phương án đúng B (câu ${slot + 1})`,
        `Phương án nhiễu C (câu ${slot + 1})`,
        `Phương án nhiễu D (câu ${slot + 1})`,
      ];
    }

    const snippet = quote.slice(0, 40).replace(/\s+/g, ' ');
    return {
      ...base,
      type,
      stem: `Câu hỏi ${slot + 1} (${type}/${difficulty}): Dựa vào "${snippet}", hãy xác định nhận định phù hợp nhất ($x^2 + 1 > 0$).`,
      options,
    };
  });

  return JSON.stringify({ questions });
}

function buildGradeJson(): string {
  return JSON.stringify({
    fraction: 0.75,
    feedback:
      'Bài làm nêu được ý chính theo đáp án chuẩn và rubric, cần trình bày thêm bước suy luận trung gian để đạt điểm tối đa.',
  });
}

function buildVisionJson(): string {
  return JSON.stringify({
    text: 'Câu 1: Giải phương trình $x^2 + 1 = 0$ trên tập số thực $\\mathbb{R}$.\nA. Phương trình vô nghiệm\nB. $x = 1$\nC. $x = -1$\nD. $x = 0$\nĐáp án: A',
    uncertain: false,
    warnings: [],
  });
}

function buildAssistantReply(systemText: string, userText: string): string {
  const hasDocSource = /"id":"D1"/.test(systemText);
  const citation = hasDocSource ? ' Theo tài liệu [D1],' : '';
  return (
    `Chào bạn,${citation} đây là phần giải thích chi tiết cho câu hỏi "${userText.slice(0, 60)}".\n\n` +
    `Ta xét biểu thức đại số $x^2 + 1 = 0$ trên tập số thực: vì $x^2 \\ge 0$ với mọi $x \\in \\mathbb{R}$ nên $x^2 + 1 \\ge 1 > 0$. ` +
    `Hãy kiểm tra lại từng bước biến đổi trước khi kết luận.`
  );
}

export async function startMockAiServer(): Promise<MockAiServer> {
  const stats = { requests: 0, chatRequests: 0, streamRequests: 0 };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];

    req.on('data', chunk => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    req.on('end', () => {
      stats.requests += 1;
      const rawBody = Buffer.concat(chunks).toString('utf8');

      if (req.method === 'GET' && reqUrl.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      const isOpenAiChat =
        req.method === 'POST' &&
        (reqUrl.pathname === '/v1/chat/completions' ||
          reqUrl.pathname === '/chat/completions');

      if (isOpenAiChat) {
        stats.chatRequests += 1;
        let payload: ChatCompletionPayload = {};
        try {
          payload = JSON.parse(rawBody) as ChatCompletionPayload;
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Invalid JSON' } }));
          return;
        }

        const messages = payload.messages ?? [];
        const systemText = messages
          .filter(m => m.role === 'system')
          .map(m => extractText(m.content))
          .join('\n');
        const userText = messages
          .filter(m => m.role === 'user')
          .map(m => extractText(m.content))
          .join('\n');

        if (payload.stream) {
          stats.streamRequests += 1;
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });

          const fullText = buildAssistantReply(systemText, userText);
          const midpoint = Math.ceil(fullText.length / 2);
          const parts = [fullText.slice(0, midpoint), fullText.slice(midpoint)];

          for (const part of parts) {
            if (!part) continue;
            res.write(
              `data: ${JSON.stringify({
                id: 'mock-stream-1',
                object: 'chat.completion.chunk',
                choices: [{ index: 0, delta: { content: part }, finish_reason: null }],
              })}\n\n`,
            );
          }

          res.write(
            `data: ${JSON.stringify({
              id: 'mock-stream-1',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`,
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        const schemaName = payload.response_format?.json_schema?.name ?? '';
        let content: string;
        if (schemaName === 'StudyForgeQuiz' || userText.includes('Kế hoạch:')) {
          content = buildQuizJson(userText);
        } else if (schemaName === 'StudyForgeGrade' || userText.includes('<student_answer>')) {
          content = buildGradeJson();
        } else if (schemaName === 'DocumentPage' || systemText.includes('bộ đọc tài liệu')) {
          content = buildVisionJson();
        } else {
          content = JSON.stringify({ ok: true, echo: userText.slice(0, 80) });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'mock-chat-1',
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content,
                },
              },
            ],
          }),
        );
        return;
      }

      // Optional Gemini-style REST fallback if ever configured directly
      if (req.method === 'POST' && /\/models\/.+:(generateContent|streamGenerateContent)$/.test(reqUrl.pathname)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ ok: true }) }],
                },
                finishReason: 'STOP',
              },
            ],
          }),
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `Mock AI route not found: ${reqUrl.pathname}` } }));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock AI server');
  }

  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    port: addr.port,
    stats,
    close: () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
      }),
  };
}
