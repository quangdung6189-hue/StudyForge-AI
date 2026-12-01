// Lucian UX/UI Prompt #215 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#215
// Ported to React / Next.js with Lucian #086 (Streaming AI Answer) and #224 (Traceable Sources)
'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePathname } from 'next/navigation';
import type { AssistantSource } from '@/server/assistant';
import type { AssistantConfigPublicDTO } from '@/server/assistant-config';
import { MathText } from '@/components/common/MathText';
import './assistant.css';
import { prepareChatImage, type ChatImage } from './assistant-image';
import { AssistantConfigPanel } from './AssistantConfigPanel';
import { motion, useDragControls, useReducedMotion } from 'motion/react';

function StudyForgeBotLogo({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Spark antenna */}
      <path
        d="M14 2.2v3.1M14 2.2l1.2 1.2M14 2.2L12.8 3.4"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Bot head shield */}
      <rect
        x="4.2"
        y="6.4"
        width="19.6"
        height="15.2"
        rx="6"
        stroke="currentColor"
        strokeWidth="2"
      />
      {/* Tail speech accent */}
      <path
        d="M9.5 21.6v2.6l3.4-2.6"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Expressive visor eyes + smart spark */}
      <circle cx="10.4" cy="13.5" r="1.55" fill="currentColor" />
      <circle cx="17.6" cy="13.5" r="1.55" fill="currentColor" />
      <path
        d="M11.6 17.1c1.3.95 3.5.95 4.8 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImage[];
  sources?: AssistantSource[];
  warnings?: string[];
};

const STORAGE_PREFIX = 'studyforge.assistant.v1';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const MATH_WORD_ALLOWLIST = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'log', 'ln', 'lg', 'exp', 'lim', 'sup', 'inf', 'max', 'min',
  'mod', 'gcd', 'lcm', 'det', 'dim', 'ker', 'deg', 'arg',
]);

function isLikelyMathSpanAfterDigitDollar(inner: string, afterClosingChar: string): boolean {
  if (!inner) return false;
  if (/[0-9]/.test(afterClosingChar)) return false;
  if (/[,;\s+\-*/=<>]$/.test(inner)) return false;
  const stripped = inner.replace(/\\[A-Za-z]+\{[^}]*\}/g, '').replace(/\\[A-Za-z]+/g, '');
  if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu.test(stripped)) {
    return false;
  }
  const words = stripped.match(/[A-Za-z]{2,}/g);
  if (words && words.some((word) => !MATH_WORD_ALLOWLIST.has(word.toLowerCase()))) {
    return false;
  }
  return /[+\-*/=<>^_\\]/.test(inner) || /^\d+(?:[.,]\d+)?$/.test(inner);
}

function splitCurrencyOutsideBlockMath(
  line: string,
): Array<{ type: 'currency' | 'text'; value: string }> {
  const out: Array<{ type: 'currency' | 'text'; value: string }> = [];
  let cursor = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      out.push({ type: 'text', value: line.slice(plainStart, end) });
    }
  };

  while (cursor < line.length) {
    const dollarIdx = line.indexOf('$', cursor);
    if (dollarIdx === -1) break;

    if ((dollarIdx > 0 && line[dollarIdx - 1] === '\\') || line[dollarIdx + 1] === '$') {
      cursor = dollarIdx + (line[dollarIdx + 1] === '$' ? 2 : 1);
      continue;
    }

    const prevChar = dollarIdx > 0 ? line[dollarIdx - 1] : '';
    const isPrecededByBoundary = dollarIdx === 0 || /[\s(["'“‘>:;,\-–—/]/.test(prevChar);
    const afterDollar = line.slice(dollarIdx + 1);
    const amountMatch = afterDollar.match(
      /^(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)(?=$|[\s),.;:!?\]"'”’\-–—/])/,
    );

    if (isPrecededByBoundary && amountMatch) {
      const closeOffset = afterDollar.indexOf('$');
      if (closeOffset !== -1) {
        const inner = afterDollar.slice(0, closeOffset);
        const afterClosingChar = afterDollar[closeOffset + 1] ?? '';
        if (isLikelyMathSpanAfterDigitDollar(inner, afterClosingChar)) {
          cursor = dollarIdx + 1 + closeOffset + 1;
          continue;
        }
      }
      const tokenEnd = dollarIdx + 1 + amountMatch[0].length;
      flushPlain(dollarIdx);
      out.push({ type: 'currency', value: line.slice(dollarIdx, tokenEnd) });
      plainStart = tokenEnd;
      cursor = tokenEnd;
      continue;
    }

    const closeOffset = afterDollar.indexOf('$');
    if (closeOffset !== -1) {
      cursor = dollarIdx + 1 + closeOffset + 1;
    } else {
      cursor = dollarIdx + 1;
    }
  }

  flushPlain(line.length);
  return out;
}

function renderInlineWithMath(text: string, keyPrefix: string) {
  return text.split(/(`[^`\n]+`|`[^`\n]*$)/g).map((chunk, idx) => {
    if (!chunk) return null;
    if (chunk.startsWith('`')) {
      const codeText =
        chunk.endsWith('`') && chunk.length >= 2 ? chunk.slice(1, -1) : chunk.slice(1);
      return (
        <code key={`${keyPrefix}-code-${idx}`} className="u215-inline-code">
          {codeText}
        </code>
      );
    }
    return chunk.split(/(\$\$[\s\S]*?\$\$)/g).map((seg, sIdx) => {
      if (!seg) return null;
      if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length >= 4) {
        return <MathText key={`${keyPrefix}-blk-${idx}-${sIdx}`} text={seg} inline />;
      }
      const lines = seg.split('\n');
      return lines.map((line, lIdx) => (
        <Fragment key={`${keyPrefix}-ln-${idx}-${sIdx}-${lIdx}`}>
          {lIdx > 0 && <br />}
          {line
            ? splitCurrencyOutsideBlockMath(line).map((tok, tIdx) =>
                tok.type === 'currency' ? (
                  <span key={`${keyPrefix}-cur-${idx}-${sIdx}-${lIdx}-${tIdx}`}>{tok.value}</span>
                ) : (
                  <MathText
                    key={`${keyPrefix}-math-${idx}-${sIdx}-${lIdx}-${tIdx}`}
                    text={tok.value}
                    inline
                  />
                ),
              )
            : null}
        </Fragment>
      ));
    });
  });
}

function Content({ text }: { text: string }) {
  return text.split(/(```[\s\S]*?```|```[\s\S]*$)/g).map((part, index) => {
    if (!part) return null;
    if (part.startsWith('```')) {
      return (
        <pre key={index}>
          <code>{part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</code>
        </pre>
      );
    }
    return <span key={index}>{renderInlineWithMath(part, String(index))}</span>;
  });
}

export function LucianAssistant({
  userId,
  modelLabel,
}: {
  userId?: string;
  modelLabel?: string;
}) {
  const pathname = usePathname();
  const storageKey = userId ? `${STORAGE_PREFIX}:${userId}` : STORAGE_PREFIX;

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [documents, setDocuments] = useState<{ id: string; title: string }[]>([]);
  const [documentId, setDocumentId] = useState('');
  const [lookup, setLookup] = useState(false);
  const [attached, setAttached] = useState<ChatImage[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AssistantConfigPublicDTO | null>(null);

  const reducedMotion = useReducedMotion();
  const dragControls = useDragControls();
  const dialogRef = useRef<HTMLElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const preparingImages = useRef(false);
  const control = useRef<AbortController | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const fetched = useRef(false);
  const configFetched = useRef(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedKeyRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      control.current?.abort();
      if (pending.current) clearTimeout(pending.current);
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  // Hydrate conversation state from userId-scoped sessionStorage on mount / user switch
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      try {
        const raw = window.sessionStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            messages?: unknown;
            documentId?: unknown;
            lookup?: unknown;
          };
          if (Array.isArray(parsed.messages)) {
            const validMessages = parsed.messages
              .filter(
                (item): item is Message =>
                  Boolean(item) &&
                  typeof item === 'object' &&
                  typeof (item as Message).id === 'string' &&
                  ((item as Message).role === 'user' || (item as Message).role === 'assistant') &&
                  typeof (item as Message).content === 'string',
              )
              .slice(-12);
            setMessages(validMessages);
          }
          if (typeof parsed.documentId === 'string') setDocumentId(parsed.documentId);
          if (typeof parsed.lookup === 'boolean') setLookup(parsed.lookup);
        }
      } catch {
        // Ignore corrupt sessionStorage entries
      } finally {
        hydratedKeyRef.current = storageKey;
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [storageKey]);

  // Persist committed conversation state to sessionStorage
  useEffect(() => {
    if (hydratedKeyRef.current !== storageKey || busy) return;
    const storable = messages
      .filter((m) => m.content.trim().length > 0 || (m.warnings?.length ?? 0) > 0 || (m.sources?.length ?? 0) > 0)
      .slice(-12);
    try {
      window.sessionStorage.setItem(
        storageKey,
        JSON.stringify({ messages: storable, documentId, lookup }),
      );
    } catch {
      try {
        const stripped = storable.map((m) => {
          const { images: _ignored, ...rest } = m;
          return rest;
        });
        window.sessionStorage.setItem(
          storageKey,
          JSON.stringify({ messages: stripped, documentId, lookup }),
        );
      } catch {
        // Ignore storage quota / privacy mode errors
      }
    }
  }, [messages, documentId, lookup, busy, storageKey]);

  useEffect(() => {
    if (pathname.startsWith('/quizzes/take')) {
      control.current?.abort();
      const t = window.setTimeout(() => setOpen(false), 0);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [pathname]);

  const close = useCallback(() => {
    setOpen(false);
    launcher.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(
      () => field.current?.focus({ preventScroll: true }),
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350,
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) =>
            !el.hasAttribute('disabled') &&
            el.getAttribute('aria-hidden') !== 'true' &&
            !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
            el.getClientRects().length > 0 &&
            window.getComputedStyle(el).visibility !== 'hidden',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !dialog.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    if (!fetched.current) {
      fetched.current = true;
      fetch('/api/documents?limit=100')
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data) => {
          if (Array.isArray(data?.items)) setDocuments(data.items);
        })
        .catch(() => {
          fetched.current = false;
        });
    }
    if (!configFetched.current) {
      configFetched.current = true;
      fetch('/api/assistant/config')
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data) => {
          if (data && typeof data.activeModel === 'string') {
            setAiConfig(data as AssistantConfigPublicDTO);
          }
        })
        .catch(() => {
          configFetched.current = false;
        });
    }
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  useEffect(() => {
    const node = list.current;
    if (node && node.scrollHeight - node.scrollTop - node.clientHeight < 200) {
      node.scrollTop = node.scrollHeight;
    }
  }, [messages, busy]);

  async function attach(files: File[]) {
    if (busy || preparingImages.current || !files.length) return;
    if (attached.length + files.length > 3) {
      setError('Mỗi lượt tối đa 3 ảnh. Hãy bỏ bớt ảnh đã chọn.');
      return;
    }
    preparingImages.current = true;
    setPreparing(true);
    setError('');
    try {
      const ready: ChatImage[] = [];
      for (const file of files) {
        ready.push(await prepareChatImage(file));
      }
      setAttached((current) => [...current, ...ready]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      preparingImages.current = false;
      setPreparing(false);
    }
  }

  async function send(text: string) {
    text = text.trim();
    if ((!text && !attached.length) || busy || preparingImages.current) return;
    if (!text) text = 'Đọc và giải thích nội dung trong ảnh này.';
    const id = crypto.randomUUID();
    const abort = new AbortController();
    control.current = abort;

    const history = [
      ...messages.filter((m) => m.content),
      {
        id: crypto.randomUUID(),
        role: 'user' as const,
        content: text,
        ...(attached.length ? { images: attached } : {}),
      },
    ].slice(-12);

    let imageBudget = 3;
    const wireMessages = [...history]
      .reverse()
      .map((message) => {
        const images = message.images?.slice(-imageBudget);
        const kept = imageBudget > 0 ? images ?? [] : [];
        imageBudget -= kept.length;
        return {
          role: message.role,
          content: message.content.slice(0, 4000),
          ...(kept.length ? { images: kept.map((image) => image.dataUrl) } : {}),
        };
      })
      .reverse();

    setMessages([...history, { id, role: 'assistant', content: '' }]);
    setAttached([]);
    setInput('');
    setError('');
    setBusy(true);
    setStatus('Đang kết nối AI…');

    let content = '';
    let sources: AssistantSource[] = [];
    let warnings: string[] = [];
    let finished = false;

    const commit = () => {
      pending.current = null;
      setMessages((current) =>
        current.map((m) => (m.id === id ? { ...m, content, sources, warnings } : m)),
      );
    };

    const schedule = () => {
      if (!pending.current) pending.current = setTimeout(commit, 40);
    };

    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          messages: wireMessages,
          ...(documentId ? { documentId } : {}),
          lookup,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const msg =
          typeof data?.error?.message === 'string'
            ? data.error.message
            : `Chưa kết nối được trợ lý (HTTP ${response.status}).`;
        throw new Error(msg);
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const consume = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (event.event === 'status') setStatus(event.message);
        if (event.event === 'sources') {
          sources = event.sources;
          warnings = event.warnings;
          schedule();
        }
        if (event.event === 'delta') {
          content += event.text;
          schedule();
        }
        if (event.event === 'error') throw new Error(event.message);
        if (event.event === 'done') finished = true;
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          lines.forEach(consume);
          if (done) break;
        }
        if (buffer.trim()) consume(buffer);
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }

      if (!finished) throw new Error('Câu trả lời bị ngắt. Bạn có thể gửi lại câu hỏi.');
    } catch (err) {
      setError(abort.signal.aborted ? 'Đã dừng trả lời.' : (err as Error).message);
    } finally {
      if (pending.current) clearTimeout(pending.current);
      commit();
      control.current = null;
      setBusy(false);
      setStatus('');
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(input);
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedId(id);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopiedId(null), 2000);
      })
      .catch(() => {
        setError('Không sao chép được. Hãy chọn nội dung để chép.');
      });
  }

  if (pathname.startsWith('/quizzes/take')) return null;

  return (
    <div
      className={`ux u215 studyforge-assistant${busy ? ' is-gen' : ''}${
        open ? ' is-open' : ''
      }`}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          close();
        }
      }}
    >
      <button
        className="assistant-scrim"
        type="button"
        aria-label="Đóng trợ lý"
        tabIndex={open ? 0 : -1}
        onClick={close}
      />

      <motion.section
        ref={dialogRef}
        className="u215-wg"
        id="studyforge-assistant"
        role={open ? 'dialog' : undefined}
        aria-modal={open ? 'true' : undefined}
        aria-labelledby={open ? 'studyforge-assistant-title' : undefined}
        aria-hidden={!open}
        inert={!open}
        drag={!reducedMotion && open ? 'y' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 420 }}
        dragElastic={{ top: 0.08, bottom: 0.22 }}
        dragMomentum={false}
        onDrag={(_, info) => {
          const progress = Math.max(0, Math.min(1, info.offset.y / 420));
          document.documentElement.style.setProperty('--assistant-drag-progress', String(progress));
        }}
        onDragEnd={(_, info) => {
          document.documentElement.style.removeProperty('--assistant-drag-progress');
          if (info.offset.y > 110 || info.velocity.y > 650) close();
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length) {
            event.preventDefault();
            void attach(Array.from(event.dataTransfer.files));
          }
        }}
      >
        {/* Compact Brand Header with StudyForge Bot Logo & Actions */}
        <header
          className="u215-wh"
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('button, select, input')) return;
            dragControls.start(event);
          }}
        >
          <div className="assistant-drag-handle" aria-hidden="true" />
          <div className="u215-wh-top">
            <div className="u215-brand-meta">
              <span className="u215-avatar-badge" aria-hidden="true">
                <StudyForgeBotLogo size={22} />
              </span>
              <div className="u215-title-group">
                <h2 id="studyforge-assistant-title" className="u215-title">
                  Trợ lý StudyForge AI
                </h2>
                <small className="u215-sub">
                  {aiConfig
                    ? `${aiConfig.source === 'custom' ? 'Key riêng' : aiConfig.source === 'env' ? 'Hệ thống' : 'Chưa có key'} · ${aiConfig.activeModel}`
                    : modelLabel || 'Trợ lý học tập AI · STEM & Đề thi'}
                </small>
              </div>
            </div>
            <div className="u215-wh-actions">
              <button
                type="button"
                className={`u215-wh-icon-btn${configOpen ? ' is-active' : ''}`}
                aria-expanded={configOpen}
                aria-label="Cấu hình Key, Base URL và Model"
                title="Cấu hình Key, Base URL & Model"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setConfigOpen((prev) => !prev)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                </svg>
                <span className="u215-btn-label">Model / Key</span>
              </button>
              <button
                type="button"
                className="u215-wh-btn"
                disabled={busy || preparing || (!messages.length && !attached.length)}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => {
                  setMessages([]);
                  setAttached([]);
                  setError('');
                  try {
                    window.sessionStorage.removeItem(storageKey);
                  } catch {}
                  field.current?.focus();
                }}
                title="Làm mới cuộc trò chuyện"
              >
                Làm mới
              </button>
              <button
                type="button"
                className="u215-wh-close"
                aria-label="Đóng trợ lý"
                title="Đóng"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={close}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        </header>

        {configOpen ? (
          <AssistantConfigPanel
            config={aiConfig}
            onBack={() => {
              setConfigOpen(false);
              window.setTimeout(() => field.current?.focus({ preventScroll: true }), 40);
            }}
            onUpdated={(next) => setAiConfig(next)}
          />
        ) : (
          <>
            {/* Compact Context Filter Bar */}
            <div className="u215-ctx">
              <select
                aria-label="Tài liệu cho trợ lý"
                value={documentId}
                disabled={busy}
                onChange={(event) => setDocumentId(event.target.value)}
              >
                <option value="">Hướng dẫn chung &amp; Kiến thức mở rộng</option>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.title}
                  </option>
                ))}
              </select>
              <label className={`u215-lookup${lookup ? ' is-checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={lookup}
                  disabled={busy}
                  onChange={(event) => setLookup(event.target.checked)}
                />
                <span>Tra cứu Wikipedia kèm nguồn dẫn</span>
              </label>
            </div>

            {/* Messages Feed */}
            <div className="u215-ms" ref={list} role="log" aria-label="Lịch sử trò chuyện" aria-live="off" tabIndex={0}>
              {!messages.length && (
                <div className="u215-msg-row">
                  <span className="u086-av" aria-hidden="true">
                    <StudyForgeBotLogo size={16} />
                  </span>
                  <div className="u215-b bt">
                    Xin chào! Bạn có thể hỏi cách đọc tài liệu, tạo và duyệt đề thi, nhờ giải thích kiến thức, dán ảnh chụp bài hoặc nhấn <b>Model / Key</b> ở góc trên để gắn API Key riêng.
                  </div>
                </div>
              )}

              {messages.map((message) =>
                message.content || message.warnings?.length ? (
                  <div
                    key={message.id}
                    className={`u215-msg-row ${message.role === 'user' ? 'me' : ''}`}
                  >
                    {message.role === 'assistant' && (
                      <span className="u086-av" aria-hidden="true">
                        <StudyForgeBotLogo size={16} />
                      </span>
                    )}
                    <article
                      className={`u215-b ${message.role === 'user' ? 'me' : 'bt'}`}
                      aria-label={message.role === 'user' ? 'Bạn' : 'Trợ lý'}
                    >
                      {message.images && message.images.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                          {message.images.map((image, index) => (
                            <img
                              key={index}
                              src={image.dataUrl}
                              alt={image.name}
                              style={{ maxWidth: 160, maxHeight: 120, borderRadius: 8, objectFit: 'contain' }}
                            />
                          ))}
                        </div>
                      )}
                      <Content text={message.content} />
                      {busy && message.role === 'assistant' && !message.content && (
                        <span className="u086-caret" aria-hidden="true" />
                      )}
                      {message.warnings?.map((warning) => (
                        <small key={warning} className="u215-warning">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                          </svg>
                          <span>{warning}</span>
                        </small>
                      ))}
                      {message.sources?.length ? (
                        <details className="u224-sources">
                          <summary>Nguồn tham khảo ({message.sources.length})</summary>
                          {message.sources.map((source) => (
                            <div key={source.id}>
                              <b>
                                [{source.id}]{' '}
                                {source.url ? (
                                  <a href={source.url} target="_blank" rel="noreferrer">
                                    {source.title} ↗
                                  </a>
                                ) : (
                                  source.title
                                )}
                              </b>
                              <p style={{ margin: '4px 0 0', fontWeight: 400 }}>{source.quote}</p>
                            </div>
                          ))}
                        </details>
                      ) : null}
                      {message.role === 'assistant' && message.content && (
                        <button
                          className="u215-copy-btn"
                          type="button"
                          onClick={() => handleCopy(message.id, message.content)}
                        >
                          {copiedId === message.id ? 'Đã chép' : 'Sao chép'}
                        </button>
                      )}
                    </article>
                  </div>
                ) : null,
              )}

              {busy && (
                <div className="u215-msg-row">
                  <span className="u086-av" aria-hidden="true">
                    <StudyForgeBotLogo size={16} />
                  </span>
                  <div className="u215-ty" aria-label="Đang suy nghĩ">
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              )}
            </div>

            {/* Lucian #215 Quick Questions */}
            {!messages.length && (
              <div className="u215-qs" role="group" aria-label="Câu hỏi gợi ý">
                {['Hướng dẫn tạo đề', 'Cách lưu và duyệt đề', 'Ví dụ code tạo câu hỏi'].map((q) => (
                  <button
                    type="button"
                    className="u215-qk"
                    key={q}
                    disabled={busy}
                    onClick={() => void send(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {/* Status / Error */}
            <div className="u215-status" role="status" aria-live="polite">
              {busy
                ? status || 'Đang soạn câu trả lời…'
                : messages.length
                  ? 'AI có thể nhầm lẫn. Hãy kiểm chứng nội dung quan trọng.'
                  : 'Hội thoại được lưu tạm trong phiên trình duyệt này.'}
            </div>
            {error && (
              <div className="u215-error" role="alert">
                {error}
              </div>
            )}

            {/* Attachments */}
            {(attached.length > 0 || preparing) && (
              <div className="u215-attachments" aria-label="Ảnh đính kèm">
                {attached.map((image, index) => (
                  <div key={index}>
                    <img src={image.dataUrl} alt={image.name} />
                    <button
                      type="button"
                      disabled={busy || preparing}
                      aria-label={`Bỏ ảnh ${image.name}`}
                      onClick={() => setAttached((current) => current.filter((_, i) => i !== index))}
                    >
                      ×
                    </button>
                  </div>
                ))}
                {preparing && (
                  <span style={{ fontSize: 12, color: 'var(--ux-ink-3)' }}>Đang chuẩn bị ảnh…</span>
                )}
              </div>
            )}

            {/* Lucian #086 Composer Input Bar */}
            <form className="u215-ip" onSubmit={submit}>
              <input
                ref={imageInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                aria-label="Chọn ảnh"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  void attach(files);
                }}
              />
              <button
                type="button"
                className="u215-attach-btn"
                disabled={busy || preparing || attached.length >= 3}
                aria-label="Đính kèm ảnh"
                title="Đính kèm ảnh (tối đa 3 ảnh) hoặc dán Ctrl+V"
                onClick={() => imageInput.current?.click()}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <textarea
                ref={field}
                aria-label="Tin nhắn cho trợ lý"
                placeholder="Hỏi hoặc dán ảnh vào đây…"
                rows={1}
                maxLength={4000}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  const target = event.currentTarget;
                  target.style.height = 'auto';
                  target.style.height = `${Math.min(target.scrollHeight, 110)}px`;
                }}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData?.files ?? []);
                  if (files.length) {
                    event.preventDefault();
                    void attach(files);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!busy) void send(input);
                  }
                }}
              />
              {busy ? (
                <button
                  type="button"
                  className="u086-ctl is-stop"
                  onClick={() => control.current?.abort()}
                  title="Dừng câu trả lời"
                >
                  <i aria-hidden="true" />
                  Dừng
                </button>
              ) : (
                <button
                  type="submit"
                  className="u086-ctl"
                  disabled={preparing || (!input.trim() && !attached.length)}
                  title="Gửi câu hỏi"
                >
                  <svg viewBox="0 0 14 14" aria-hidden="true">
                    <path d="M7 11.5V2.5M3 6.5l4-4 4 4" />
                  </svg>
                  Gửi
                </button>
              )}
            </form>
          </>
        )}
      </motion.section>

      {/* Lucian #215 Signature Rotating Launcher Button with StudyForge Bot Logo */}
      <button
        type="button"
        className="u215-ln"
        ref={launcher}
        aria-controls="studyforge-assistant"
        aria-label={open ? 'Đóng trợ lý' : 'Mở trợ lý'}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="c" aria-hidden="true">
          <StudyForgeBotLogo size={25} />
        </span>
        <svg className="x" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
