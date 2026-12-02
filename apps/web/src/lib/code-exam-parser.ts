import type { QuestionType } from '@studyforge/contracts';
import { bottomUpLayout, unglueExamText } from './exam-layout';
import { conflictingWrittenAnswers, isGlobalAnswerHeading, matchingWrittenAnswers, nextNonemptyLines, readAnswerMarker, sameWrittenAnswers, splitQuestionContent, textAnswerParts, writtenAnswerSections, writtenAnswerValues } from './exam-answer-blocks';

export type ExamIssue = { code: string; message: string; line: number; severity: 'error' | 'warning' };
export type ExamOption = { id: string; letter: string; text: string };
export type ExamStatement = ExamOption & { verdict: boolean | null };
export type ImageRef = {
  id: string;
  position: 'stem' | 'option' | 'explanation';
  placeholder: string;
  description: string;
  sourceIndex?: number;
  src?: string;
};
export type ExamQuestion = {
  id: string; globalIndex: number; number: number; stem: string; group: string; type: QuestionType;
  options: ExamOption[]; statements: ExamStatement[]; correctOptionIds: string[]; acceptedAnswers: string[];
  points: number; explanation: string; startLine: number; endLine: number; sourceText: string;
  issues: ExamIssue[]; answerEvidence: string[];
  hasAnswer: boolean;
  hasImage: boolean;
  imageRefs: ImageRef[];
  answerMethod?: 'highlight' | 'underline' | 'color' | 'bold' | 'marker' | 'table' | 'inline_key' | null;
  classification?: 'ESSAY';
};
export const QUESTION_LABELS: Record<QuestionType, string> = { single: 'Trắc nghiệm một đáp án', multiple: 'Trắc nghiệm nhiều đáp án', boolean: 'Đúng – Sai', short: 'Trả lời ngắn', fill: 'Điền từ' };
export const normalizeLine = (value: string) => (value ?? '').replace(/\u00a0/g, ' ').trim();
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();

/** Stable browser/server identity; not a secret or a security token. */
export function examId(value: string): string {
  const words = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (const char of value) for (let i = 0; i < 4; i++) words[i] = Math.imul(words[i] ^ char.charCodeAt(0), 0x01000193 + i * 2) >>> 0;
  const hex = words.map(word => word.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function isSectionHeader(value: string): boolean {
  const text = fold(normalizeLine(value));
  if (/^\[!b:\$.*\$\]$/.test(text)) return true;
  if (/^(truong|ubnd|phong gd|de cuong|de kiem tra|huong dan cham|bang dap an)\b/.test(text)) return true;
  return /^(?:cau\s*\d+[.:]\s*)?(?:(?:phan|nhom|muc|chuong|chu de|part|section)\s+(?:[ivxlcdm]+|\d+|sinh)\b|[ivx]+[.)]\s+|(?:trac nghiem|cau hoi dung|dung\s*[/–-]?\s*sai|tra loi ngan|tu luan|dien tu)\s*(?:$|[.:]|nhieu|mot|dung|tra|chon))/.test(text);
}
const headerKind = (text: string): QuestionType | undefined => {
  const value = fold(text);
  return /dung\s*[/–-]?\s*sai/.test(value) ? 'boolean' : /chon nhieu|nhieu dap an|nhieu y dung|nhieu lua chon/.test(value) ? 'multiple' : /dien tu|dien khuyet|dien cho trong/.test(value) ? 'fill' : /tra loi ngan/.test(value) ? 'short' : /trac nghiem|lua chon/.test(value) ? 'single' : undefined;
};
const qStart = /^(?:Câu hỏi|Câu|Cau|Question|Bài|Bai)\s*(\d+)\s*[.:)]\s*(.*)$|^(\d+)[.)]\s+(.+)$/iu;

/** Patterns that indicate an image placeholder or reference in exam text. */
const imagePatterns = [
  /\[(?:Hình|Hinh|hình|hinh)\s*[^\]]*\]/giu,
  /\[(?:Sơ đồ|So do|sơ đồ|Biểu đồ|Bieu do|biểu đồ|Đồ thị|Do thi|đồ thị)\s*[^\]]*\]/giu,
  /\[(?:Bảng|Bang|bảng)\s*[^\]]*\]/giu,
  /\((?:Hình|Hinh|hình)\s+\d[^\)]*\)/giu,
  /(?:Hình|Hinh|Figure|Fig\.?|Diagram)\s+\d+(?:\.\d+)?(?:\s*[.:])?/giu,
  /\[(?:không đọc rõ|hình ảnh|image|figure|diagram)\]/giu,
  /embedded-image/gi,
  /\[(?:Ảnh|Anh|Photo|Minh họa|Minh hoa)\s*[^\]]*\]/giu,
];

/** Detect image references in text, returning all found placeholders with positions. */
export function detectImageRefs(
  stem: string,
  options: { letter: string; text: string }[],
  explanation: string,
  mediaMap?: Record<number, string>
): { hasImage: boolean; imageRefs: ImageRef[] } {
  const refs: ImageRef[] = [];
  let counter = 0;
  const scan = (text: string, position: ImageRef['position']) => {
    const occupied: [number, number][] = [];
    for (const pattern of imagePatterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) {
        const start = match.index ?? 0, end = start + match[0].length;
        if (occupied.some(([s, e]) => Math.max(start, s) < Math.min(end, e))) continue;
        occupied.push([start, end]);
        counter++;
        const numMatch = match[0].match(/\d+/);
        const sourceIndex = numMatch ? Number(numMatch[0]) : counter;
        const src = mediaMap ? (mediaMap[sourceIndex] || mediaMap[counter]) : undefined;
        const colonIdx = match[0].indexOf(':');
        const extractedDesc =
          colonIdx !== -1
            ? match[0]
                .slice(colonIdx + 1)
                .replace(/[\]\)]+$/, '')
                .trim()
            : '';
        refs.push({
          id: `img-${counter}`,
          position,
          placeholder: match[0],
          description: extractedDesc,
          sourceIndex,
          ...(src ? { src } : {}),
        });
      }
    }
  };
  scan(stem, 'stem');
  for (const option of options) scan(option.text, 'option');
  scan(explanation, 'explanation');
  return { hasImage: refs.length > 0, imageRefs: refs };
}

export function parseExamCode(code: string, mediaMap?: Record<number, string>): { questions: ExamQuestion[]; groups: string[]; issues: ExamIssue[] } {
  const lines = unglueExamText(code).text.split('\n');
  const nextLines = nextNonemptyLines(lines);
  const questions: ExamQuestion[] = [], groups: string[] = [], issues: ExamIssue[] = [];
  let group = '', kind: QuestionType | undefined, current: { start: number; number: number; lines: string[]; group: string; kind?: QuestionType; plain: boolean; region: 'body' | 'answer' | 'explanation' } | undefined;
  let inTable = false, tableSection = '', numbers: string[] = [];
  const table = new Map<string, { answer: string; quote: string }>();
  const occurrences = new Map<string, number>();
  const flush = (end: number) => {
    if (!current) return;
    const block = current; current = undefined;
    const key = `${block.group}:${block.number}`, occurrence = occurrences.get(key) ?? 0; occurrences.set(key, occurrence + 1);
    const id = examId(`${key}:${occurrence}`);
    const localIssues: ExamIssue[] = [], answerEvidence: string[] = [];
    const add = (issue: string, message: string, severity: 'error' | 'warning' = 'error') => localIssues.push({ code: issue, message, severity, line: block.start + 1 });
    let first = block.lines[0] ?? '', points = 1, type = block.kind;
    const explicitType = first.match(/\[type:(single|multiple|boolean|short|fill|essay)\]/i);
    const explicitEssay = explicitType?.[1].toLowerCase() === 'essay';
    if (explicitType) { type = explicitEssay ? 'short' : explicitType[1].toLowerCase() as QuestionType; first = first.replace(explicitType[0], '').trim(); }
    const point = first.match(/\[([\d.,]+)\s*(?:điểm|đ|points?)\]/iu);
    if (point) { points = Number(point[1].replace(',', '.')); first = first.replace(point[0], '').trim(); }
    const separated = splitQuestionContent([first, ...block.lines.slice(1)].filter(line => !/^\s*\[\[\/?SF_TABLE\]\]\s*$/.test(line)));
    const layout = bottomUpLayout(separated.body, block.group, explicitType ? type : undefined);
    if (explicitEssay && !layout.choiceFooter) layout.kind = 'essay';
    if (layout.kind && layout.kind !== 'essay' && !explicitType) type = layout.kind;
    if (layout.choiceFooter) type = layout.kind === 'multiple' ? 'multiple' : 'single';
    for (const notice of layout.notices) add(notice.code, notice.message, notice.requiresReview ? 'error' : 'warning');
    if (layout.kind === 'essay') add('ESSAY_REQUIRES_MANUAL_GRADING', 'Câu tự luận được giữ nguyên; không đưa vào chấm trắc nghiệm tự động.');
    first = layout.lines[0] ?? '';
    if (!(points > 0 && points <= 100)) add('INVALID_POINTS', 'Điểm câu phải lớn hơn 0 và không quá 100.');
    const textParts = textAnswerParts(separated);
    const stemLines = [first], options: ExamOption[] = [], statements: ExamStatement[] = [];
    const marked: string[] = [], answers: string[] = textParts.answers.map(answer => layout.kind === 'boolean' && layout.lines.filter(line => /^[a-h][)]\s+/iu.test(line)).length === 1 && /^(?:Đúng|Sai|Đ|S)$/iu.test(answer.text) ? `a - ${answer.text}` : answer.text); const explanation = textParts.explanation;
    answerEvidence.push(...textParts.answers.map(answer => answer.quote));
    const checkboxLetters = new Set<string>();
    const verdicts = new Map<string, boolean>();
    const hasBooleanAnswers = answers.some(ans => /([a-h])\s*[-:=]\s*(?:Đúng|Sai|Đ|S|true|false)(?=\s*[,;]|\s*$)/iu.test(ans));
    const hasInlineBooleanVerdicts = layout.lines.slice(1).some(l => /^[a-h]\)\s+.+\s+(?:ĐÚNG|SAI|Đ|S)(?:\s+[xX✗✘])?\s*$/iu.test(normalizeLine(l)));
    let optionStart = -1;
    for (let i = layout.lines.length - 1; i >= 1; i--) {
      if (/^(?:[\s*✓✔√☑]|\[[xX✓✔√ ]\])*(?:A\.|A\*\.)(?:\s+|$)/u.test(normalizeLine(layout.lines[i]))) {
        optionStart = i;
        break;
      }
    }
    if (optionStart < 0 && !layout.choiceFooter && type !== 'boolean') {
      optionStart = layout.lines.findIndex((l, idx) => idx > 0 && /^(?:[\s*✓✔√☑]|\[[xX✓✔√ ]\])*(?:[A-H]\.|[A-H]\*\.)\s+/u.test(normalizeLine(l)));
    }
    const isActuallyBoolean = optionStart < 0 && (type === 'boolean' || hasBooleanAnswers || hasInlineBooleanVerdicts);
    for (const [bodyIndex, raw] of layout.lines.slice(1).entries()) {
      const line = normalizeLine(raw); if (!line || /^\[\[\/?SF_TABLE\]\]$/.test(line)) continue;
      if (layout.kind === 'essay' || (optionStart > 0 && bodyIndex + 1 < optionStart)) { stemLines.push(raw); continue; }
      const choices = [...line.matchAll(/(?:^|\s+)((?:[\s*✓✔√☑]|\[[xX✓✔√ ]\])*)(?:([A-H])\.|([A-H])\*\.|([a-h])\))\s+(.*?)(?=(?:\s+(?:[\s*✓✔√☑]|\[[xX✓✔√ ]\])*(?:[A-H]\.|[A-H]\*\.|[a-h]\))\s+)|$)/gu)];
      const checkbox = line.match(/^\[([xX ]?)\]\s+(.+)$/);
      if (checkbox) checkboxLetters.add(String.fromCharCode(65 + options.length));
      if (choices.length || checkbox) {
        const entries = checkbox ? [{ label: String.fromCharCode(65 + options.length), text: checkbox[2], marked: checkbox[1].toLowerCase() === 'x', lower: false }] : choices.map(m => {
          const rawLetter = m[2] || m[3] || m[4];
          const prefixMarker = m[1] ?? '';
          const isMarkedPrefix = /[✓✔√☑*]|\[[xX✓✔√]\]/.test(prefixMarker) || Boolean(m[3]);
          return { label: rawLetter.toUpperCase(), text: m[5], marked: isMarkedPrefix, lower: Boolean(m[4]) };
        });
        if (!checkbox && entries.every(e => e.lower) && !isActuallyBoolean) {
          stemLines.push(raw);
          continue;
        }
        for (const entry of entries) {
          let text = entry.text.trim();
          const hasStar = entry.marked || /\s*\*$/.test(text) || /^\s*\*/.test(text);
          const hasCheck = /(?:^|\s)[✓✔√☑]\s*|\s*[✓✔√☑]\s*$/.test(text) || /(?:^|\s)\[[xX✓✔√]\]\s*|\s*\[[xX✓✔√]\]\s*$/.test(text);
          const hasAnswerTag = /\[\s*Đáp án\s*\*?\s*\]/iu.test(text);
          const isMarked = hasStar || hasCheck || hasAnswerTag;
          text = text.replace(/\[\s*Đáp án\s*\*?\s*\]|(?:^|\s)[✓✔√☑]\s*|\s*[✓✔√☑]\s*$|(?:^|\s)\[[xX✓✔√]\]\s*|\s*\[[xX✓✔√]\]\s*$|^\s*\*|\s*\*$/giu, '').trim();
          if (entry.lower || isActuallyBoolean) {
            type = 'boolean';
            const verdict = text.match(/\s+(ĐÚNG|SAI|Đ|S)(?:\s+[xX✗✘])?\s*$/iu);
            let value: boolean | null = verdict ? !['s', 'sai'].includes(fold(verdict[1])) : isMarked ? true : null;
            if (isMarked && value === false) add('ANSWER_CONFLICT', `Ý ${entry.label.toLowerCase()} vừa có dấu đánh đúng vừa có đáp án Sai.`);
            if (verdict) text = text.slice(0, verdict.index).trim();
            if (value !== null) { verdicts.set(entry.label, value); answerEvidence.push(raw); }
            statements.push({ id: examId(`${id}:${entry.label}`), letter: entry.label.toLowerCase(), text, verdict: value });
          } else {
            options.push({ id: examId(`${id}:${entry.label}`), letter: entry.label, text });
            if (isMarked) { marked.push(entry.label); answerEvidence.push(raw); }
          }
        }
      } else if (options.length) options[options.length - 1].text += '\n' + raw;
      else if (statements.length) statements[statements.length - 1].text += '\n' + raw;
      else stemLines.push(raw);
    }
    const stem = stemLines.join('\n').trim();
    if (!stem) add('EMPTY_STEM', 'Thiếu nội dung câu hỏi.');
    if (/\[(?:cần xác minh|can xac minh|verify)\]/iu.test(block.lines.join('\n'))) add('REQUIRES_REVIEW', 'Dấu màu/ký hiệu chưa rõ hoặc có mâu thuẫn. Đối chiếu bản gốc trước khi dùng.');
    if (occurrence) add('DUPLICATE_NUMBER', `Trùng số Câu ${block.number} trong cùng phần.`, 'warning');
    const isMultipleStem = /(?:chọn|những|các)\s+(?:phát biểu|đáp án|mệnh đề|khẳng định|ý|câu)\s+(?:đúng|nào đúng)|chọn nhiều|nhiều hơn một đáp án|chọn tất cả/iu.test(stem);
    if (isMultipleStem && !explicitType && (type === 'single' || !type)) type = 'multiple';
    type ??= options.length ? (isMultipleStem ? 'multiple' : 'single') : /_{2,}|\(\.{2,}\)|\(…\)|\(\u2026\)|\[\s*\.{2,}\s*\]|\[\s*_{2,}\s*\]|điền\s+(?:vào\s+)?chỗ\s+(?:trống|khuyết)/iu.test(stem) ? 'fill' : 'short';
    if (checkboxLetters.size && !explicitType && !block.kind) type = 'multiple';
    if (!layout.choiceFooter && !options.length && !statements.length && !explicitType && !block.kind && /phân tích|chứng minh|trình bày|vẽ hình|ghép đôi|sắp xếp/iu.test(stem)) add('UNSUPPORTED', 'Câu tự luận dài/ghép đôi/sắp xếp cần chọn lại dạng, không tự coi là trả lời ngắn.');
    if (!layout.choiceFooter && /tự luận/iu.test(block.group) && !/trả lời ngắn/iu.test(block.group) && !explicitType) add('UNSUPPORTED', 'Phần tự luận chưa được hỗ trợ chấm tự động. Chọn lại dạng và xác minh nội dung.');
    const tableAnswer = table.get(`${block.group}:${block.number}`) ?? table.get(`:${block.number}`);
    if (tableAnswer) { answers.push(tableAnswer.answer); answerEvidence.push(tableAnswer.quote); }
    const chosen = new Set(marked); const acceptedAnswers: string[] = [];
    for (const answer of answers) {
      if (!answer.trim()) continue;
      if (type === 'boolean') {
        const parts = [...answer.matchAll(/([a-h])\s*[-:=]\s*(Đúng|Sai|Đ|S|true|false)(?=\s*[,;]|\s*$)/giu)];
        if (!parts.length) { add('INVALID_BOOLEAN', 'Đáp án đúng–sai cần dạng a - Đ, b - S.'); continue; }
        if (answer.replace(/([a-h])\s*[-:=]\s*(Đúng|Sai|Đ|S|true|false)(?=\s*[,;]|\s*$)/giu, '').replace(/[,;\s]/g, '')) add('INVALID_BOOLEAN', 'Dòng đáp án đúng–sai còn ký hiệu chưa đọc được.');
        for (const part of parts) {
          const letter = part[1].toUpperCase(), value = !['s', 'sai', 'false'].includes(fold(part[2]));
          if (!statements.some(statement => statement.letter.toUpperCase() === letter)) add('INVALID_BOOLEAN', `Đáp án ý ${part[1]} không có nhận định tương ứng.`);
          if (verdicts.has(letter) && verdicts.get(letter) !== value) add('ANSWER_CONFLICT', `Ý ${part[1]} có đáp án mâu thuẫn.`);
          verdicts.set(letter, value);
        }
      } else if (type === 'short' || type === 'fill') acceptedAnswers.push(...writtenAnswerValues(answer, layout.kind === 'essay'));
      else {
        if (!/^[A-H](?:\s*[,;|]\s*[A-H])*\.?$/i.test(answer)) { add('INVALID_ANSWER', 'Đáp án lựa chọn phải là A–H, nhiều đáp án cách nhau bằng dấu phẩy.'); continue; }
        const letters = [...answer.toUpperCase().matchAll(/[A-H]/g)].map(m => m[0]);
        if (chosen.size && [...chosen].sort().join() !== [...new Set(letters)].sort().join()) add('ANSWER_CONFLICT', 'Ký hiệu tại phương án và dòng/bảng đáp án không khớp.');
        letters.forEach(letter => chosen.add(letter));
      }
    }
    if ((type === 'short' || type === 'fill') && conflictingWrittenAnswers(textParts.answers, layout.kind === 'essay')) add('ANSWER_CONFLICT', 'Các dòng đáp án trả lời chưa thống nhất; cần đối chiếu bản gốc.');
    if (type === 'boolean') {
      if (new Set(statements.map(statement => statement.letter)).size !== statements.length) add('DUPLICATE_STATEMENT', 'Trùng nhãn nhận định đúng–sai.');
      for (const statement of statements) { statement.verdict = verdicts.get(statement.letter.toUpperCase()) ?? null; if (statement.verdict === null) add('MISSING_ANSWER', `Ý ${statement.letter} chưa có đáp án Đúng/Sai.`); }
      if (!statements.length) add('INVALID_BOOLEAN', 'Câu đúng–sai cần các ý a), b), c), d).');
    } else if (type === 'single' || type === 'multiple') {
      if (options.length < 2 || options.length > 8) add('INVALID_OPTIONS', 'Cần từ 2 đến 8 phương án cho câu trắc nghiệm.');
      if (new Set(options.map(o => o.letter)).size !== options.length) add('DUPLICATE_OPTION', 'Trùng ký hiệu phương án.');
      if (options.some((option, index) => option.letter !== String.fromCharCode(65 + index))) add('OPTION_SEQUENCE', 'Nhãn phương án phải liên tục A, B, C… Kiểm tra phương án bị thiếu hoặc sai thứ tự.');
      if ([...chosen].some(letter => !options.some(option => option.letter === letter))) add('INVALID_ANSWER', 'Đáp án tham chiếu phương án không tồn tại.');
      if (!chosen.size) add('MISSING_ANSWER', 'Chưa có đáp án. Hệ thống không tự chọn A.');
      if (chosen.size > 1 && type === 'single') {
        if (explicitType?.[1] === 'single' || (block.kind === 'single' && !explicitType && !isMultipleStem)) add('MULTIPLE_IN_SINGLE', 'Câu một đáp án đang có nhiều lựa chọn đúng.'); else type = 'multiple';
      }
    } else if (!acceptedAnswers.length) add('MISSING_ANSWER', 'Chưa có đáp án trả lời ngắn/điền từ.');
    if ((type === 'short' || type === 'fill') && (options.length || statements.length)) add('TYPE_CONFLICT', 'Dạng trả lời ngắn không được có phương án lựa chọn.');
    let hasAnswer = false;
    let answerMethod: 'highlight' | 'underline' | 'color' | 'bold' | 'marker' | 'table' | 'inline_key' | null = null;
    if (type === 'single' || type === 'multiple') {
      hasAnswer = chosen.size > 0;
    } else if (type === 'boolean') {
      hasAnswer = statements.length > 0 && statements.some(s => s.verdict !== null);
    } else if (type === 'short' || type === 'fill') {
      hasAnswer = acceptedAnswers.length > 0;
    }
    if (hasAnswer) {
      const evidenceStr = answerEvidence.join('\n');
      if (/\[\s*Đáp án\s*\]/iu.test(evidenceStr)) {
        answerMethod = /highlight/i.test(evidenceStr) ? 'highlight' : /underline/i.test(evidenceStr) ? 'underline' : 'marker';
      } else if (tableAnswer) {
        answerMethod = 'table';
      } else if (answers.length > 0 && textParts.answers.length > 0) {
        answerMethod = 'inline_key';
      } else if (marked.length > 0 || statements.some(s => s.verdict !== null)) {
        answerMethod = 'marker';
      }
    }
    const imageDetection = detectImageRefs(stem, options, explanation.trim(), mediaMap);
    if (imageDetection.hasImage && imageDetection.imageRefs.every(ref => !ref.description)) {
      add('IMAGE_REFERENCE', 'Câu hỏi có tham chiếu hình ảnh/sơ đồ/đồ thị nhưng chưa có mô tả nội dung hình; cần đối chiếu bản gốc.', 'warning');
    }
    questions.push({ id, globalIndex: questions.length + 1, number: block.number, stem, group: block.group, type, options, statements, correctOptionIds: options.filter(option => chosen.has(option.letter)).map(option => option.id), acceptedAnswers: [...new Set(acceptedAnswers)], points, explanation: explanation.trim(), startLine: block.start + 1, endLine: end, sourceText: lines.slice(block.start, end).join('\n'), issues: localIssues, answerEvidence, hasAnswer, hasImage: imageDetection.hasImage, imageRefs: imageDetection.imageRefs, answerMethod, ...(layout.kind === 'essay' ? { classification: 'ESSAY' as const } : {}) });
  };
  // Collect answer tables first, including sections whose numbering restarts.
  for (let i = 0; i < lines.length; i++) {
    const line = normalizeLine(lines[i]);
    if (isGlobalAnswerHeading(line, nextLines[i])) { inTable = true; continue; }
    if (!inTable) { if (isSectionHeader(line)) tableSection = line.replace(/^\[!b:\$|\$\]$/g, '').trim(); continue; }
    if (isSectionHeader(line) && !/bảng đáp án/iu.test(line)) { tableSection = line.replace(/^\[!b:\$|\$\]$/g, '').trim(); numbers = []; continue; }
    const row = line.match(/^Câu\s+([\d\s\t|]+)$/iu);
    if (row) { numbers = row[1].split(/[\s|]+/).filter(Boolean); continue; }
    const choices = line.match(/^(?:Chọn|Đáp án)\s+(.+)$/iu);
    if (choices && numbers.length) { const values = choices[1].split(/[\t|]+| {2,}/).filter(Boolean); const cells = values.length === numbers.length ? values : choices[1].split(/\s+/); if (cells.length === numbers.length) numbers.forEach((number, index) => table.set(`${tableSection}:${number}`, { answer: cells[index], quote: line })); }
    const inlinePairs = [...line.matchAll(/(?:^|[\s,|;])(?:Câu\s*)?(\d+)\s*[-.:=]?\s*([A-Ha-h]|\d+(?:[.,]\d+)?|[a-h]\s*[-:=]\s*(?:Đúng|Sai|Đ|S|true|false))(?=[\s,|;]|$)/giu)];
    if (inTable && inlinePairs.length >= 2) {
      for (const pair of inlinePairs) {
        table.set(`${tableSection}:${pair[1]}`, { answer: pair[2], quote: line });
        table.set(`:${pair[1]}`, { answer: pair[2], quote: line });
      }
    }
  }
  inTable = false;
  for (let index = 0; index < lines.length; index++) {
    const line = normalizeLine(lines[index]);
    if (isGlobalAnswerHeading(line, nextLines[index])) { flush(index); inTable = true; continue; }
    if (inTable) continue;
    if (isSectionHeader(line)) { flush(index); group = line.replace(/^\[!b:\$|\$\]$/g, '').trim(); kind = headerKind(group); if (!groups.includes(group)) groups.push(group); continue; }
    if (/^(?:Trang\s+\d+(?:\s*\/\s*\d+)?|--\s*\d+\s+of\s+\d+\s*--)$/iu.test(line)) continue;
    const match = line.match(qStart);
    if (match && !(match[3] && current && (!current.plain || current.region !== 'body'))) {
      flush(index); const content = match[2] ?? match[4], part = splitQuestionContent([content]);
      current = { start: index, number: Number(match[1] ?? match[3]), lines: [content], group, kind, plain: !!match[3], region: part.region ?? 'body' };
    } else if (kind === 'short' && (!current || current.plain || current.region !== 'body' || /\?\s*$/.test(current.lines[0] ?? '')) && (!current || current.region === 'body' || readAnswerMarker(nextLines[index])?.kind === 'answer') && /\?\s*$/.test(line) && !/^(?:[A-Ha-h][.)]|Đáp án|Trả lời)/iu.test(line)) {
      flush(index); current = { start: index, number: questions.filter(question => question.group === group).length + 1, lines: [line], group, kind, plain: true, region: 'body' };
    } else if (current) {
      current.lines.push(lines[index]); const part = splitQuestionContent([line]);
      if (part.region && part.region !== 'body') current.region = part.region;
    }
  }
  flush(lines.length);
  const written = writtenAnswerSections(lines);
  const numberCounts = new Map<number, number>();
  for (const q of questions) numberCounts.set(q.number, (numberCounts.get(q.number) ?? 0) + 1);
  for (const q of questions.filter(question => question.type === 'short' || question.type === 'fill' || question.classification === 'ESSAY')) {
    const matches = matchingWrittenAnswers(written, q.number, q.group, numberCounts.get(q.number) === 1);
    const keys = matches.filter(item => item.text.trim());
    if (!keys.length) continue;
    const external = textAnswerParts({ body: [], answers: keys.map(item => ({ text: item.text, quote: item.quote })), explanation: keys.map(item => item.explanation).filter(Boolean).join('\n'), answerTail: [] });
    if (keys.some(item => /\[Cần xác minh\]/iu.test(item.quote))) q.issues.push({ code: 'REQUIRES_REVIEW', message: 'Phần đáp án cuối đề có dấu cần xác minh; đối chiếu bản gốc trước khi dùng.', severity: 'error', line: q.startLine });
    const values = [...new Set(external.answers.flatMap(item => writtenAnswerValues(item.text, q.classification === 'ESSAY')))];
    if (conflictingWrittenAnswers(external.answers, q.classification === 'ESSAY') || q.acceptedAnswers.length && !sameWrittenAnswers(q.acceptedAnswers, values)) q.issues.push({ code: 'ANSWER_CONFLICT', message: 'Đáp án sau câu và phần đáp án cuối đề chưa thống nhất; cần đối chiếu.', severity: 'error', line: q.startLine });
    else if (!q.acceptedAnswers.length) { q.acceptedAnswers = values; q.answerEvidence.push(...external.answers.map(item => item.quote)); q.issues = q.issues.filter(issue => issue.code !== 'MISSING_ANSWER'); }
    q.explanation ||= external.explanation;
  }
  issues.push(...questions.flatMap(question => question.issues));
  return { questions, groups, issues };
}

export function questionCode(q: ExamQuestion): string {
  const header = `Câu ${q.number}: [type:${q.classification === 'ESSAY' ? 'essay' : q.type}] [${Number(q.points.toFixed(4))}đ] ${q.stem}`;
  const lines = [header];
  if (q.type === 'boolean') {
    if (q.statements.length) lines.push('');
    q.statements.forEach(statement => lines.push(`${statement.letter}) ${statement.text}`));
    const answers = q.statements.filter(statement => statement.verdict !== null).map(statement => `${statement.letter} - ${statement.verdict ? 'Đ' : 'S'}`);
    if (answers.length) {
      lines.push('');
      lines.push(`Đáp án: ${answers.join(', ')}`);
    }
  } else if (q.type === 'short' || q.type === 'fill') {
    if (q.acceptedAnswers.length) {
      lines.push('');
      lines.push(`Đáp án: ${q.acceptedAnswers.join(' | ')}`);
    }
  } else {
    if (q.options.length) lines.push('');
    q.options.forEach(option => lines.push(`${option.letter}. ${option.text}`));
    const selected = q.options.filter(option => q.correctOptionIds.includes(option.id));
    if (selected.length) {
      lines.push('');
      lines.push(`Đáp án: ${selected.map(option => option.letter).join(', ')}`);
    }
  }
  // An ordinary visual edit must not turn an unparsed/contradictory fragment into a verified key.
  // Keep a blocking marker until the teacher explicitly verifies the changed question.
  if (q.issues.some(issue => issue.severity === 'error' && !['MISSING_ANSWER', 'INVALID_POINTS', 'ESSAY_REQUIRES_MANUAL_GRADING', 'UNSUPPORTED'].includes(issue.code)) && !q.stem.includes('[Cần xác minh]')) lines[0] += ' [Cần xác minh]';
  if (q.explanation) {
    if (lines[lines.length - 1] !== '') lines.push('');
    lines.push(`Lời giải: ${q.explanation}`);
  }
  return lines.join('\n');
}

export function replaceExamQuestion(code: string, question: ExamQuestion, patch: Partial<ExamQuestion> | null): string {
  const lines = unglueExamText(code).text.split('\n');
  lines.splice(question.startLine - 1, question.endLine - question.startLine + 1, ...(patch ? [questionCode({ ...question, ...patch }), ''] : []));
  return lines.join('\n');
}

export function normalizeExamCode(code: string): string {
  const parsed = parseExamCode(code); let next = unglueExamText(code).text;
  // Work in place, keeping preambles, section headings and unclassified text/table blocks.
  for (let index = parsed.questions.length - 1; index >= 0; index--) {
    const question = parsed.questions[index];
    // Formatting is not a repair operation: never erase malformed answer/type evidence.
    if (question.issues.some(issue => issue.severity === 'error' && !['MISSING_ANSWER', 'REQUIRES_REVIEW', 'ANSWER_CONFLICT'].includes(issue.code))) continue;
    next = replaceExamQuestion(next, question, {});
  }
  return next;
}

export function allocateExamPoints(code: string, total = 10): string {
  const { questions } = parseExamCode(code); if (!questions.length) return code;
  const units = Math.round(total * 100), base = Math.floor(units / questions.length), remainder = units % questions.length;
  const lines = unglueExamText(code).text.split('\n');
  for (let i = 0; i < questions.length; i++) {
    const line = questions[i].startLine - 1, points = (base + (i < remainder ? 1 : 0)) / 100;
    const old = /\[[\d.,]+\s*(?:điểm|đ|points?)\]/iu;
    lines[line] = old.test(lines[line]) ? lines[line].replace(old, `[${points}đ]`) : lines[line].replace(qStart, (_match, number, rest, plain, plainRest) => `Câu ${number ?? plain}: [${points}đ] ${rest ?? plainRest}`);
  }
  return lines.join('\n');
}

export function readExamImport(text: string): { code: string; title?: string; minutes?: number } {
  let result: { code: string; title?: string; minutes?: number } = { code: text };
  if (text.trimStart().startsWith('{')) {
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('JSON bản soạn không hợp lệ.'); }
    const data = value as { format?: unknown; code?: unknown; title?: unknown; minutes?: unknown } | null;
    if (!data || data.format !== 'studyforge.exam.v1' || typeof data.code !== 'string') throw new Error('JSON phải có format studyforge.exam.v1 và trường code dạng văn bản.');
    if (data.title !== undefined && (typeof data.title !== 'string' || data.title.length > 200)) throw new Error('Tên đề trong JSON chưa hợp lệ.');
    if (data.minutes !== undefined && (typeof data.minutes !== 'number' || !Number.isInteger(data.minutes) || data.minutes < 1 || data.minutes > 1440)) throw new Error('Thời gian trong JSON phải từ 1–1440 phút.');
    result = { code: data.code, ...(typeof data.title === 'string' ? { title: data.title } : {}), ...(typeof data.minutes === 'number' ? { minutes: data.minutes } : {}) };
  }
  if (!result.code.trim()) throw new Error('Chưa có nội dung để nhập.');
  if (result.code.length > 250000) throw new Error('Bản soạn quá dài, tối đa 250.000 ký tự.');
  return result;
}

export const EXAM_SAMPLE = `PHẦN I. TRẮC NGHIỆM\n\nCâu 1: Hai cộng hai bằng bao nhiêu?\nA. 3\n*B. 4\nC. 5\nD. 6\n\nPHẦN II. ĐÚNG – SAI\n\nCâu 1: Xét các nhận định sau:\na) Hai cộng hai bằng bốn.\nb) Hai cộng hai bằng năm.\nĐáp án: a - Đ, b - S\n\nPHẦN III. TRẢ LỜI NGẮN\n\nCâu 1: Thủ đô của Việt Nam là gì?\nĐáp án: Hà Nội | Ha Noi`;