'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'motion/react';
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion';
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';
import type {
  AttemptGradedResultDTO,
  AttemptStartResponse,
  AttemptSubmitResponse,
  QuizSettingsConfig,
  StudentAttemptQuestionDTO,
} from '@studyforge/contracts';
import { MathText } from '@/components/common/MathText';
import { useFeedback, useOnline } from '@/components/ui/Feedback';
import { readStudyPrefs } from '@/lib/personalization';
import { Modal } from '@/components/ui/Modal';
import { ExamResultReview } from '@/components/exam/ExamResultReview';
import { ExamSecurityGuard } from '@/components/exam/ExamSecurityGuard';
import {
  MatchingInput,
  BooleanStatementsInput,
  OrderingInput,
  PracticeFeedback,
  QuestionAudio,
  type CheckFeedback,
} from '@/components/exam/QuestionInputs';
import './exam-room.css';

export interface ExamRoomViewProps {
  mode: 'authenticated' | 'public';
}

interface QuestionImageRef {
  id?: string;
  src?: string;
  placeholder: string;
}

type ExamQuestion = StudentAttemptQuestionDTO & {
  imageRefs?: QuestionImageRef[];
};

type AttemptPayload = Omit<AttemptStartResponse, 'questions'> & {
  questions: ExamQuestion[];
  learnerName?: string | null;
  quizSettings?: Partial<QuizSettingsConfig>;
};

type ResultPayload = Partial<AttemptSubmitResponse> & {
  score?: number;
  totalPoints?: number;
  passed?: boolean;
  details?: AttemptGradedResultDTO;
  isPracticeMode?: boolean;
  passingScore?: number;
  violations?: number;
};

const hasAnswer = (values?: string[]) =>
  Array.isArray(values) && values.some((value) => value !== '');

export function ExamRoomView({ mode }: ExamRoomViewProps) {
  const isPublic = mode === 'public';
  const baseEndpoint = isPublic ? '/api/public/attempts' : '/api/attempts';
  const storagePrefix = isPublic ? 'sf_pub_attempt_' : 'sf_attempt_';
  const flagPrefix = isPublic ? 'sf_pub_flags_' : 'sf_flags_';

  const searchParams = useSearchParams();
  const initialCode = searchParams.get('code') || '';

  const [shareCodeOverride, setShareCodeOverride] = useState<string | null>(null);
  const shareCode = shareCodeOverride ?? initialCode.toUpperCase();

  const [guestName, setGuestName] = useState('');
  const [attempt, setAttempt] = useState<AttemptPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [timeLeftSec, setTimeLeftSec] = useState<number>(0);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error' | 'offline'>('saved');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState<ResultPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [starting, setStarting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [timeNotice, setTimeNotice] = useState('');
  const [flags, setFlags] = useState<Set<string>>(new Set());
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [checked, setChecked] = useState<Record<string, CheckFeedback>>({});
  const [checking, setChecking] = useState(false);
  const [deckBusy, setDeckBusy] = useState(false);
  const [violations, setViolations] = useState(0);

  const online = useOnline();
  const router = useRouter();
  const { toast } = useFeedback();
  const reduceMotion = useShouldReduceMotion();

  const answersRef = useRef(answers);
  const lastSavedRef = useRef<Record<string, string[]>>({});
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const aliveRef = useRef(true);
  const violationsRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  const clearAutosaveTimers = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (saveAbortRef.current) {
      saveAbortRef.current.abort();
      saveAbortRef.current = null;
    }
  }, []);

  const startAttempt = useCallback(
    async (codeToUse?: string, retry = false) => {
      const raw = codeToUse ?? shareCode;
      const code = raw.trim().toUpperCase();
      if (!code) {
        setErrorMsg('Vui lòng nhập mã đề thi để bắt đầu.');
        return;
      }

      setErrorMsg('');
      setSubmitError('');
      clearAutosaveTimers();
      submittingRef.current = false;
      submittedRef.current = false;

      if (retry) {
        setResult(null);
        setAnswers({});
        setChecked({});
        setCurrentIdx(0);
        setFlags(new Set());
        setFlaggedOnly(false);
        setViolations(0);
        violationsRef.current = 0;
        lastSavedRef.current = {};
      }

      try {
        const bodyPayload = isPublic
          ? {
              shareCode: code,
              ...(guestName.trim() ? { guestName: guestName.trim() } : {}),
              retry,
            }
          : { shareCode: code, retry };

        const res = await fetch(`${baseEndpoint}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });

        const data = (await res.json().catch(() => ({}))) as AttemptPayload & {
          error?: { message?: string };
        };
        if (!aliveRef.current) return;
        if (!res.ok || !data.attemptId) {
          setErrorMsg(
            data.error?.message || `Máy chủ chưa phản hồi hợp lệ (HTTP ${res.status}). Hãy thử lại.`,
          );
          return;
        }

        setShareCodeOverride(code);
        setAttempt(data);
        setChecked(data.checked || {});
        const initViolations = Number(data.violations ?? 0);
        setViolations(initViolations);
        violationsRef.current = initViolations;

        try {
          setFlags(
            new Set(JSON.parse(localStorage.getItem(`${flagPrefix}${data.attemptId}`) || '[]')),
          );
        } catch {
          setFlags(new Set());
        }

        let initialAnswers: Record<string, string[]> = data.answers || {};
        try {
          const cached = localStorage.getItem(`${storagePrefix}${data.attemptId}`);
          if (cached) {
            const parsed: unknown = JSON.parse(cached);
            if (parsed && typeof parsed === 'object') {
              initialAnswers = {
                ...initialAnswers,
                ...(parsed as Record<string, string[]>),
              };
            }
          }
        } catch {
          // Ignore corrupted cache
        }

        setAnswers(Object.keys(initialAnswers).length > 0 ? initialAnswers : {});
        lastSavedRef.current = data.answers || {};

        if (data.isSubmitted) {
          submittedRef.current = true;
          setResult(data);
        } else {
          setResult(null);
        }

        const remaining = Math.max(
          0,
          Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000),
        );
        setTimeLeftSec(remaining);
      } catch (err: unknown) {
        if (aliveRef.current) {
          setErrorMsg(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ');
        }
      }
    },
    [shareCode, guestName, isPublic, baseEndpoint, storagePrefix, flagPrefix, clearAutosaveTimers],
  );

  const handleStart = useCallback(
    async (codeToUse?: string, retry = false) => {
      setStarting(true);
      try {
        await startAttempt(codeToUse, retry);
      } finally {
        if (aliveRef.current) setStarting(false);
      }
    },
    [startAttempt],
  );

  // Authenticated /quizzes/take?code=... retains immediate auto-entry;
  // Public /vao-thi?code=... prefills shareCode so guests can optionally enter their name first.
  useEffect(() => {
    if (isPublic || !initialCode) return;
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) await handleStart(initialCode);
    };
    void run();
    return () => {
      active = false;
    };
  }, [isPublic, initialCode, handleStart]);

  const handleSubmit = useCallback(
    async (overrideAnswers?: Record<string, string[]>) => {
      if (!attempt || submitting || submittingRef.current || submittedRef.current) return;
      submittingRef.current = true;
      clearAutosaveTimers();
      setSubmitting(true);
      setSubmitError('');

      const finalAnswers = overrideAnswers || answersRef.current;
      const maxRetries = 2;

      for (let attemptCount = 0; attemptCount <= maxRetries; attemptCount++) {
        try {
          const res = await fetch(`${baseEndpoint}/${attempt.attemptId}/submit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              answers: finalAnswers,
              ...(violationsRef.current > 0 ? { violations: violationsRef.current } : {}),
            }),
          });
          const data = (await res.json()) as ResultPayload & { error?: { message?: string } };
          if (!aliveRef.current) return;
          if (res.ok) {
            submittedRef.current = true;
            submittingRef.current = false;
            try {
              localStorage.removeItem(`${storagePrefix}${attempt.attemptId}`);
            } catch {
              // Ignore storage errors
            }
            setResult(data);
            setSubmitting(false);
            return;
          }

          if (attemptCount === maxRetries) {
            setSubmitError(
              data.error?.message ||
                'Không thể nộp bài do nghẽn mạng máy chủ. Vui lòng bấm thử lại.',
            );
          }
        } catch {
          if (!aliveRef.current) return;
          if (attemptCount === maxRetries) {
            setSubmitError(
              'Lỗi kết nối khi nộp bài. Vui lòng kiểm tra mạng và bấm Thử nộp lại.',
            );
          }
        }

        if (attemptCount < maxRetries) {
          await new Promise((r) => setTimeout(r, 1000 * (attemptCount + 1)));
        }
      }

      submittingRef.current = false;
      if (aliveRef.current) setSubmitting(false);
    },
    [attempt, submitting, baseEndpoint, storagePrefix, clearAutosaveTimers],
  );

  const submitRef = useRef(handleSubmit);
  useEffect(() => {
    submitRef.current = handleSubmit;
  }, [handleSubmit]);

  // Warn before accidental navigation during active exam
  useEffect(() => {
    if (!attempt || result) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [attempt, result]);

  // Countdown timer calculated directly from server expiresAt with auto-submit jitter
  useEffect(() => {
    if (!attempt || result) return;
    let autoTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(attempt.expiresAt).getTime() - Date.now()) / 1000),
      );
      setTimeLeftSec(remaining);
      if (remaining === 300 && readStudyPrefs().autoRemindTimer) {
        setTimeNotice('Còn 5 phút làm bài.');
      } else if (remaining === 60) {
        setTimeNotice('Còn 1 phút làm bài. Bài sẽ tự nộp khi hết giờ.');
      }
      if (remaining <= 0) {
        clearInterval(interval);
        const jitter = Math.floor(Math.random() * 1500);
        autoTimer = setTimeout(() => {
          void submitRef.current();
        }, jitter);
      }
    }, 1000);
    return () => {
      clearInterval(interval);
      if (autoTimer) clearTimeout(autoTimer);
    };
  }, [attempt, result]);

  // Delta autosave: Only send dirty answers and abort cleanly on submit to avoid 409 races
  useEffect(() => {
    if (
      !attempt ||
      result ||
      submitting ||
      submittingRef.current ||
      submittedRef.current ||
      Object.keys(answers).length === 0
    ) {
      return;
    }

    try {
      localStorage.setItem(`${storagePrefix}${attempt.attemptId}`, JSON.stringify(answers));
    } catch {
      // Ignore storage quota errors
    }
    if (!online) return;

    const saveTimer = setTimeout(async () => {
      saveTimerRef.current = null;
      if (!aliveRef.current || submittingRef.current || submittedRef.current) return;

      const dirty: Record<string, string[]> = {};
      for (const [qId, vals] of Object.entries(answers)) {
        const saved = lastSavedRef.current[qId];
        if (!saved || JSON.stringify(saved) !== JSON.stringify(vals)) {
          dirty[qId] = vals;
        }
      }

      if (Object.keys(dirty).length === 0) {
        setSaveStatus('saved');
        return;
      }

      const controller = new AbortController();
      saveAbortRef.current = controller;
      setSaveStatus('saving');
      try {
        const res = await fetch(`${baseEndpoint}/${attempt.attemptId}/save-answers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answers: dirty }),
          signal: controller.signal,
        });
        if (!aliveRef.current || submittingRef.current || submittedRef.current) return;
        if (res.ok) {
          lastSavedRef.current = { ...lastSavedRef.current, ...dirty };
          setSaveStatus('saved');
        } else {
          setSaveStatus('error');
        }
      } catch (err) {
        if (
          (err as Error).name === 'AbortError' ||
          !aliveRef.current ||
          submittingRef.current ||
          submittedRef.current
        ) {
          return;
        }
        setSaveStatus('error');
      } finally {
        if (saveAbortRef.current === controller) {
          saveAbortRef.current = null;
        }
      }
    }, 1000);
    saveTimerRef.current = saveTimer;

    return () => {
      clearTimeout(saveTimer);
      if (saveTimerRef.current === saveTimer) saveTimerRef.current = null;
      if (saveAbortRef.current) {
        saveAbortRef.current.abort();
        saveAbortRef.current = null;
      }
    };
  }, [answers, attempt, result, online, submitting, baseEndpoint, storagePrefix]);

  const checkAnswer = async (questionId: string) => {
    const values = answers[questionId] || [];
    if (!attempt || checking || !values.some((v) => v !== '')) return;
    setChecking(true);
    try {
      const res = await fetch(`${baseEndpoint}/${attempt.attemptId}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId, values }),
      });
      const data = (await res.json()) as CheckFeedback & { error?: { message?: string } };
      if (!res.ok) throw new Error(data.error?.message || 'Chưa kiểm tra được đáp án.');
      setChecked((prev) => ({ ...prev, [questionId]: data }));
      lastSavedRef.current = { ...lastSavedRef.current, [questionId]: values };
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setChecking(false);
    }
  };

  const practiceWrongAnswers = async () => {
    if (isPublic || !attempt || deckBusy) return;
    setDeckBusy(true);
    try {
      const res = await fetch('/api/study/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'attempt', attemptId: attempt.attemptId }),
      });
      const data = (await res.json()) as {
        created?: number;
        deck?: string;
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(data.error?.message || 'Chưa tạo được bộ ôn tập.');
      toast(
        data.created
          ? `Đã thêm ${data.created} thẻ ôn tập từ câu sai.`
          : 'Các câu sai đã có trong bộ ôn tập.',
        'success',
      );
      router.push(`/study?deck=${encodeURIComponent(data.deck ?? '')}`);
    } catch (err) {
      toast((err as Error).message, 'danger');
      setDeckBusy(false);
    }
  };

  const setAnswer = (questionId: string, values: string[]) => {
    if (checked[questionId]) return;
    setSaveStatus(online ? 'saving' : 'offline');
    setAnswers((prev) => ({ ...prev, [questionId]: values }));
  };

  const viewKey = attempt ? (result ? 'result' : `room-${attempt.attemptId}`) : 'join';
  useEffect(() => {
    if (viewKey === 'join') return;
    document.querySelector('.app-content')?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [viewKey]);

  const formatTimer = (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const mm = mins.toString().padStart(2, '0');
    const ss = secs.toString().padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  const attemptId = attempt?.attemptId;
  const toggleFlag = useCallback(
    (questionId: string) => {
      setFlags((prev) => {
        const next = new Set(prev);
        if (next.has(questionId)) next.delete(questionId);
        else next.add(questionId);
        try {
          localStorage.setItem(`${flagPrefix}${attemptId}`, JSON.stringify([...next]));
        } catch {
          // Ignore storage error
        }
        return next;
      });
    },
    [attemptId, flagPrefix],
  );

  const handleSelectOption = useCallback(
    (questionId: string, optionId: string, isMultiple = false) => {
      if (checked[questionId]) return;
      setSaveStatus(online ? 'saving' : 'offline');
      setAnswers((prev) => {
        const current = prev[questionId] || [];
        if (isMultiple) {
          const next = current.includes(optionId)
            ? current.filter((id) => id !== optionId)
            : [...current, optionId];
          return { ...prev, [questionId]: next };
        }
        return { ...prev, [questionId]: [optionId] };
      });
    },
    [checked, online],
  );

  const goTo = useCallback(
    (next: number) => {
      if (!attempt) return;
      const clamped = Math.max(0, Math.min(attempt.questions.length - 1, next));
      if (clamped === currentIdx) return;
      setCurrentIdx(clamped);
    },
    [attempt, currentIdx],
  );

  // Keyboard: A–H / 1–9 pick an option, ← → move between questions (never while typing)
  useEffect(() => {
    if (!attempt || result || confirmOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) {
        return;
      }
      const q = attempt.questions[currentIdx];
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(currentIdx + 1);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(currentIdx - 1);
        return;
      }
      if ((event.key === 'f' || event.key === 'F') && q) {
        event.preventDefault();
        toggleFlag(q.id);
        return;
      }
      if (
        !q?.options?.length ||
        q.type === 'fill' ||
        q.type === 'short' ||
        q.type === 'ordering' ||
        q.type === 'matching' ||
        Boolean(q.booleanStatements?.length)
      ) {
        return;
      }
      const key = event.key.toUpperCase();
      let index = -1;
      if (/^[A-H]$/.test(key)) index = key.charCodeAt(0) - 65;
      else if (/^[1-9]$/.test(key)) index = Number(key) - 1;
      if (index < 0 || index >= q.options.length) return;
      event.preventDefault();
      handleSelectOption(q.id, q.options[index].id, q.type === 'multiple');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [attempt, currentIdx, result, confirmOpen, goTo, toggleFlag, handleSelectOption]);

  const requestSubmit = () => {
    setConfirmOpen(true);
  };

  const resetToEntry = () => {
    clearAutosaveTimers();
    submittingRef.current = false;
    submittedRef.current = false;
    setAttempt(null);
    setResult(null);
    setAnswers({});
    setChecked({});
    setFlags(new Set());
    setFlaggedOnly(false);
    setCurrentIdx(0);
    setViolations(0);
    violationsRef.current = 0;
    setErrorMsg('');
    setSubmitError('');
    setShareCodeOverride('');
    lastSavedRef.current = {};
  };

  // View 1: Enter code screen
  if (!attempt) {
    return (
      <div className="ux take-exam-canvas">
        <div className="ambient-radial-glow" aria-hidden="true" />

        <div className="join-card">
          <div className="join-icon-badge" aria-hidden="true">
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 13.5V4a2 2 0 0 1 2-2h8.5L20 7.5V20a2 2 0 0 1-2 2h-5.5" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M10.42 12.61a2.1 2.1 0 1 1 2.97 2.97L7.95 21 4 22l1-3.95 5.42-5.44Z" />
            </svg>
          </div>

          <h1 className="join-title">
            {isPublic ? 'Vào phòng thi trực tuyến' : 'Phòng thi trực tuyến'}
          </h1>
          <p className="join-desc">
            {isPublic
              ? 'Nhập mã đề thi từ giáo viên để làm bài kiểm tra hoặc luyện tập ngay không cần đăng nhập.'
              : 'Nhập mã chia sẻ đề thi từ giáo viên để bắt đầu làm bài.'}
          </p>

          <div className="join-field">
            {isPublic && (
              <label className="join-field-label" htmlFor="join-share-code">
                <span>Mã đề thi</span>
              </label>
            )}
            <input
              id="join-share-code"
              className="join-input"
              placeholder="VD: SINHHOC8DEMO"
              value={shareCode}
              onChange={(e) => setShareCodeOverride(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && !starting && handleStart()}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              aria-label="Mã đề thi"
              aria-invalid={Boolean(errorMsg)}
            />
          </div>

          {isPublic && (
            <div className="join-field">
              <label className="join-field-label" htmlFor="join-guest-name">
                <span>Tên hiển thị</span>
                <span className="join-field-opt">Tùy chọn</span>
              </label>
              <input
                id="join-guest-name"
                className="join-name-input"
                type="text"
                maxLength={80}
                placeholder="Không bắt buộc — bỏ trống vào thi ngay"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !starting && handleStart()}
                autoComplete="name"
                aria-label="Tên hiển thị"
              />
            </div>
          )}

          {errorMsg && (
            <div key={errorMsg} className="join-error" role="alert">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            className="join-btn"
            onClick={() => handleStart()}
            type="button"
            disabled={starting}
            aria-busy={starting}
          >
            {starting ? (
              <>
                <span className="join-spin" aria-hidden="true" />
                <span>Đang mở phòng thi…</span>
              </>
            ) : (
              <>
                <span>Bắt đầu làm bài thi</span>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </>
            )}
          </button>

          <div className="join-foot" aria-hidden="true">
            <span>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              Đáp án khoá phía máy chủ
            </span>
            <span>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              Tự lưu mỗi giây
            </span>
          </div>
        </div>
      </div>
    );
  }

  // View 3: Result Screen
  if (result) {
    const questionsList = result.details?.questions || [];
    const incorrectQuestions = questionsList.filter((q) => !q.correct);
    const correctCount = questionsList.length - incorrectQuestions.length;
    const total = Number(result.totalPoints) || 0;
    const score = Number(result.score) || 0;
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((score / total) * 100))) : 0;
    const scoreDecimals = Math.min(2, (String(result.score ?? '0').split('.')[1] || '').length);
    const maxAttempts: number | null = attempt.maxAttempts ?? null;
    const usedAttempts = (attempt.attemptsUsed ?? 0) + (attempt.isSubmitted ? 0 : 1);
    const attemptsLeft = maxAttempts ? Math.max(0, maxAttempts - usedAttempts) : null;
    const pendingCount = questionsList.filter((q) => q.pendingReview).length;
    const isPracticeResult = Boolean(result.isPracticeMode ?? attempt.isPracticeMode);
    const passingScore = Number(
      result.passingScore ?? attempt.passingScore ?? attempt.quizSettings?.passingScore ?? 50,
    );
    const recordedViolations = Number(result.violations ?? violations ?? 0);
    const securityWasOn = Boolean(attempt.quizSettings?.examSecurity);

    return (
      <div className="ux res-page">
        <div
          className="res-card"
          style={
            {
              '--res-tone': result.passed ? 'var(--ux-mint)' : 'var(--ux-danger)',
            } as React.CSSProperties
          }
        >
          <div className="res-ring-wrap">
            <svg className="res-ring" viewBox="0 0 120 120" aria-hidden="true">
              <circle className="res-ring-bg" cx="60" cy="60" r="52" pathLength={100} />
              <circle
                className="res-ring-fg"
                cx="60"
                cy="60"
                r="52"
                pathLength={100}
                style={{ '--pct': pct } as React.CSSProperties}
              />
            </svg>
            <div className="res-ring-center">
              <CountingNumber
                className="res-score"
                number={score}
                decimalPlaces={scoreDecimals}
                delay={250}
              />
              <span className="res-score-total">/ {result.totalPoints ?? 0} điểm</span>
            </div>
          </div>

          <div className="res-status">
            {result.passed ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                <path d="M4 22h16" />
                <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
                <path d="M6 6h10" />
                <path d="M6 10h10" />
              </svg>
            )}
            {result.passed ? 'KẾT QUẢ: ĐẠT' : 'KẾT QUẢ: CẦN CỐ GẮNG'}
          </div>
          <p className="res-msg">
            {result.passed
              ? 'Chúc mừng bạn đã hoàn thành xuất sắc bài làm!'
              : `Cần đạt tối thiểu ${passingScore}% điểm để vượt qua bài này. Hãy tiếp tục ôn luyện nhé.`}
          </p>

          {questionsList.length > 0 && (
            <div className="res-metrics sf-stagger">
              <div className="res-metric">
                <b style={{ color: 'var(--ux-mint)' }}>{correctCount}</b>
                <span>Câu đúng</span>
              </div>
              <div className="res-metric">
                <b style={{ color: 'var(--ux-danger)' }}>{incorrectQuestions.length}</b>
                <span>Câu chưa đúng</span>
              </div>
              <div className="res-metric">
                <b>{pct}%</b>
                <span>Tỉ lệ điểm</span>
              </div>
            </div>
          )}

          <div className="res-actions">
            {isPublic ? (
              <>
                {isPracticeResult ? (
                  <button
                    type="button"
                    className="res-btn primary"
                    onClick={() => void handleStart(shareCode || initialCode, true)}
                    disabled={starting || attemptsLeft === 0}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                    </svg>
                    <span>
                      {starting
                        ? 'Đang mở lại…'
                        : attemptsLeft === 0
                          ? 'Đã hết lượt làm'
                          : 'Luyện tập lại'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="res-btn ink"
                    onClick={() => void handleStart(shareCode || initialCode, true)}
                    disabled={starting || attemptsLeft === 0}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                    </svg>
                    <span>
                      {starting
                        ? 'Đang mở lại…'
                        : attemptsLeft === 0
                          ? 'Đã hết lượt làm'
                          : 'Làm lại bài thi'}
                    </span>
                  </button>
                )}

                <button type="button" className="res-btn" onClick={resetToEntry}>
                  Nhập mã đề khác
                </button>

                <Link href="/" className="res-btn">
                  Về trang chủ
                </Link>
              </>
            ) : (
              <>
                <Link href="/dashboard" className="res-btn">
                  Về bảng điều khiển
                </Link>
                <button
                  type="button"
                  className="res-btn primary"
                  onClick={() => void practiceWrongAnswers()}
                  disabled={deckBusy || incorrectQuestions.length === 0}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                  <span>
                    {deckBusy
                      ? 'Đang tạo bộ ôn…'
                      : incorrectQuestions.length
                        ? `Ôn lại câu sai (${incorrectQuestions.length})`
                        : 'Không có câu sai'}
                  </span>
                </button>
                <button
                  type="button"
                  className="res-btn ink"
                  onClick={() => void handleStart(shareCode || initialCode, true)}
                  disabled={starting || attemptsLeft === 0}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
                  </svg>
                  <span>
                    {starting
                      ? 'Đang mở lại…'
                      : attemptsLeft === 0
                        ? 'Đã hết lượt làm'
                        : 'Làm lại bài thi'}
                  </span>
                </button>
              </>
            )}
          </div>

          {(maxAttempts ||
            pendingCount > 0 ||
            passingScore !== 50 ||
            (securityWasOn && recordedViolations > 0)) && (
            <p className="res-note">
              {maxAttempts
                ? `Lượt làm: ${Math.min(usedAttempts, maxAttempts)}/${maxAttempts}${attemptsLeft ? ` · còn ${attemptsLeft} lượt` : ''}. `
                : ''}
              {passingScore !== 50 ? `Ngưỡng đạt: ${passingScore}%. ` : ''}
              {securityWasOn && recordedViolations > 0
                ? `Số lần cảnh báo rời màn hình: ${recordedViolations}. `
                : ''}
              {pendingCount > 0
                ? `${pendingCount} câu trả lời ngắn đang chờ giáo viên xem xét — điểm có thể được cộng thêm.`
                : ''}
            </p>
          )}
        </div>

        <ExamResultReview
          questions={questionsList}
          allowReview={Boolean(result.details)}
          title="Chi tiết giải thích & Căn cứ trích dẫn nguồn"
        />
      </div>
    );
  }

  // View 2: Active Exam Room
  const currentQ = attempt.questions[currentIdx];
  const selectedOptions = answers[currentQ.id] || [];
  const totalQuestions = attempt.questions.length;
  const answeredCount = attempt.questions.filter((q) => hasAnswer(answers[q.id])).length;
  const unansweredCount = Math.max(0, totalQuestions - answeredCount);
  const timeLevel = timeLeftSec <= 120 ? 'danger' : timeLeftSec <= 300 ? 'warn' : 'ok';
  const isChoice = !(
    !currentQ.options ||
    currentQ.options.length === 0 ||
    currentQ.type === 'fill' ||
    currentQ.type === 'short' ||
    currentQ.type === 'ordering' ||
    currentQ.type === 'matching'
  );
  const isPractice = Boolean(attempt.isPracticeMode);
  const feedback: CheckFeedback | undefined = checked[currentQ.id];
  const isFlagged = flags.has(currentQ.id);
  const visibleIndexes = attempt.questions
    .map((_, i) => i)
    .filter((i) => !flaggedOnly || flags.has(attempt.questions[i].id));

  const effectiveSaveStatus = !online ? 'offline' : saveStatus;
  const securityEnabled = Boolean(attempt.quizSettings?.examSecurity);
  const maxViolations = Number(attempt.quizSettings?.antiCheatMaxViolations ?? 0);
  const showInstantExplanation = attempt.quizSettings?.showInstantExplanation ?? true;
  const activeLearnerLabel = isPublic
    ? attempt.guestName || guestName.trim() || 'Thí sinh tự do'
    : attempt.learnerName || 'Thí sinh';

  return (
    <div
      className="ux exam-room"
      data-exam-locked={securityEnabled ? 'true' : undefined}
    >
      <ExamSecurityGuard
        key={attempt.attemptId}
        enabled={securityEnabled}
        active={!result}
        maxViolations={maxViolations}
        learnerLabel={activeLearnerLabel}
        shareCode={shareCode || initialCode}
        violations={violations}
        onViolation={(nextCount) => {
          violationsRef.current = nextCount;
          setViolations(nextCount);
        }}
        onAutoSubmit={() => {
          setConfirmOpen(false);
          void submitRef.current();
        }}
      />

      <span className="visually-hidden" aria-live="polite">
        {timeNotice}
      </span>

      <div className="exam-header">
        <div className="exam-header-row">
          <div style={{ minWidth: 0 }}>
            <div className="exam-kicker">
              <span className="exam-live-dot" aria-hidden="true" />
              <span>{isPractice ? 'Phiên luyện tập đang diễn ra' : 'Bài kiểm tra đang diễn ra'}</span>
              {isPublic && (attempt.guestName || guestName.trim()) && (
                <span>· {attempt.guestName || guestName.trim()}</span>
              )}
            </div>
            <div className="exam-title">{attempt.quizTitle}</div>
          </div>

          <div className="exam-header-side">
            {isPractice && <span className="exam-mode-pill">Luyện tập</span>}
            <span
              className="save-pill"
              data-state={effectiveSaveStatus}
              role="status"
              aria-label={
                effectiveSaveStatus === 'saving'
                  ? 'Đang lưu'
                  : effectiveSaveStatus === 'saved'
                    ? 'Đã đồng bộ'
                    : effectiveSaveStatus === 'offline'
                      ? 'Ngoại tuyến, đáp án đã giữ trên máy'
                      : 'Lỗi lưu, đáp án đã giữ trên máy'
              }
            >
              {effectiveSaveStatus === 'saving' ? (
                <span key="saving" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span className="save-dot" aria-hidden="true" />{' '}
                  <span className="save-label">Đang lưu…</span>
                </span>
              ) : effectiveSaveStatus === 'offline' ? (
                <span key="offline" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <line x1="2" y1="2" x2="22" y2="22" />
                    <path d="M8.5 16.5a5 5 0 0 1 7 0M2 8.8a15 15 0 0 1 4.2-2.7M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.6M12 20h.01" />
                  </svg>
                  <span className="save-label">Ngoại tuyến · đã giữ trên máy</span>
                </span>
              ) : effectiveSaveStatus === 'saved' ? (
                <span key="saved" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span className="save-label">Đã đồng bộ</span>
                </span>
              ) : (
                <span key="error" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                  <span className="save-label">Lỗi lưu · đã giữ trên máy</span>
                </span>
              )}
            </span>
            <div
              className="timer-badge"
              data-level={timeLevel}
              role="timer"
              aria-label={`Thời gian còn lại ${formatTimer(timeLeftSec)}`}
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span aria-hidden="true">{formatTimer(timeLeftSec)}</span>
            </div>
          </div>
        </div>
        <div
          className="exam-progress"
          role="progressbar"
          aria-label="Số câu đã trả lời"
          aria-valuemin={0}
          aria-valuemax={totalQuestions}
          aria-valuenow={answeredCount}
        >
          <i style={{ '--p': totalQuestions ? answeredCount / totalQuestions : 0 } as React.CSSProperties} />
        </div>
      </div>

      <div className="exam-layout">
        <div className="q-box">
          <motion.div
            key={currentQ.id}
            initial={reduceMotion ? false : { opacity: 0.72 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.14 }}
          >
            <div className="q-meta">
              <span className="q-num">
                CÂU <b>{currentIdx + 1}</b> / {totalQuestions}
              </span>
              <span className="q-meta-side">
                <button
                  type="button"
                  className="q-flag"
                  aria-pressed={isFlagged}
                  onClick={() => toggleFlag(currentQ.id)}
                  title="Đánh dấu để xem lại (phím F)"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill={isFlagged ? 'currentColor' : 'none'}
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 22V4a1 1 0 0 1 1-1h12l-2.5 4.5L17 12H5" />
                  </svg>
                  {isFlagged ? 'Đã đánh dấu' : 'Xem lại sau'}
                </button>
                <span className="q-points">{currentQ.points} điểm</span>
              </span>
            </div>

            <div className="q-stem">
              <MathText text={currentQ.stem} />
            </div>
            {currentQ.type === 'multiple' && <p className="q-hint">Có thể chọn nhiều đáp án.</p>}
            {currentQ.audioUrl && <QuestionAudio src={currentQ.audioUrl} />}

            {currentQ.imageRefs && currentQ.imageRefs.length > 0 && (
              <div className="q-figure">
                {currentQ.imageRefs.map((img, iIdx) => (
                  <div
                    key={img.id || iIdx}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}
                  >
                    {img.src ? (
                      <>
                        <img src={img.src} alt={img.placeholder} />
                        <span style={{ fontSize: '11px', fontWeight: 650, color: 'var(--ux-ink-3)' }}>
                          {img.placeholder}
                        </span>
                      </>
                    ) : (
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '8px 14px',
                          background: 'var(--ux-surface)',
                          border: '1px dashed var(--ux-line-2)',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: 'var(--ux-ink-3)',
                        }}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="3" y="3" width="18" height="18" rx="2" />
                          <circle cx="9" cy="9" r="2" />
                          <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
                        </svg>
                        {img.placeholder}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {currentQ.type === 'boolean' && currentQ.booleanStatements?.length ? (
              <BooleanStatementsInput
                statements={currentQ.booleanStatements}
                value={selectedOptions}
                onChange={(values) => setAnswer(currentQ.id, values)}
                locked={Boolean(feedback)}
              />
            ) : currentQ.type === 'ordering' ? (
              <OrderingInput
                options={currentQ.options}
                value={answers[currentQ.id]}
                onChange={(ids) => setAnswer(currentQ.id, ids)}
                locked={Boolean(feedback)}
                correctOrder={feedback?.correctOptionIds}
              />
            ) : currentQ.type === 'matching' ? (
              <MatchingInput
                options={currentQ.options}
                leftIds={currentQ.matchLeft ?? []}
                value={answers[currentQ.id]}
                onChange={(pairs) => setAnswer(currentQ.id, pairs)}
                locked={Boolean(feedback)}
                correctPairs={feedback?.pairs}
              />
            ) : !isChoice ? (
              <div style={{ marginTop: '20px' }}>
                <label
                  htmlFor={`answer-${currentQ.id}`}
                  style={{
                    display: 'block',
                    fontSize: '13px',
                    fontWeight: 650,
                    color: 'var(--ux-ink-2)',
                    marginBottom: '8px',
                  }}
                >
                  Nhập câu trả lời của bạn:
                </label>
                <input
                  id={`answer-${currentQ.id}`}
                  className="q-input"
                  type="text"
                  autoComplete="off"
                  value={answers[currentQ.id]?.[0] || ''}
                  readOnly={Boolean(feedback)}
                  onChange={(e) => setAnswer(currentQ.id, [e.target.value])}
                  placeholder="Nhập câu trả lời tại đây..."
                />
              </div>
            ) : (
              (() => {
                const maxOptionLen = Math.max(
                  0,
                  ...(currentQ.options || []).map((o) => (o.text || '').length),
                );
                const optCols =
                  currentQ.type === 'boolean'
                    ? 2
                    : maxOptionLen <= 14 && currentQ.options?.length === 4
                      ? 4
                      : maxOptionLen <= 35 && currentQ.options?.length >= 2
                        ? 2
                        : 1;
                const isMultiple = currentQ.type === 'multiple';
                return (
                  <div
                    className="opt-list"
                    data-columns={optCols}
                    role={isMultiple ? 'group' : 'radiogroup'}
                    aria-label={`Phương án câu ${currentIdx + 1}`}
                  >
                    {currentQ.options?.map((opt, oIdx) => {
                      const isSelected = selectedOptions.includes(opt.id);
                      const label = String.fromCharCode(65 + oIdx);
                      const verdict = feedback
                        ? feedback.correctOptionIds.includes(opt.id)
                          ? 'right'
                          : isSelected
                            ? 'wrong'
                            : undefined
                        : undefined;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role={isMultiple ? 'checkbox' : 'radio'}
                          aria-checked={isSelected}
                          aria-disabled={Boolean(feedback) || undefined}
                          data-shape={isMultiple ? 'square' : 'round'}
                          data-verdict={verdict}
                          className={`opt-btn ${isSelected ? 'selected' : ''}`}
                          onClick={() => handleSelectOption(currentQ.id, opt.id, isMultiple)}
                        >
                          <span className="opt-letter" aria-hidden="true">
                            {label}
                          </span>
                          <span>
                            <MathText text={opt.text} inline />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()
            )}

            {isPractice &&
              (feedback ? (
                showInstantExplanation && feedback.explanation ? (
                  <PracticeFeedback feedback={feedback} />
                ) : (
                  <div
                    className="qi-feedback"
                    data-state={feedback.correct ? 'right' : feedback.credit > 0 ? 'partial' : 'wrong'}
                    role="status"
                  >
                    <div className="qi-feedback-head">
                      <b>
                        {feedback.correct
                          ? 'Chính xác!'
                          : feedback.credit > 0
                            ? 'Đúng một phần'
                            : 'Chưa đúng'}
                      </b>
                      <span className="qi-feedback-pts">
                        +{feedback.earnedPoints}/{feedback.points} điểm
                      </span>
                    </div>
                    {feedback.acceptedAnswers.length > 0 && (
                      <p>
                        <b>Đáp án chấp nhận:</b> {feedback.acceptedAnswers.join(' / ')}
                      </p>
                    )}
                    <p style={{ margin: 0 }}>
                      Giáo viên đã ẩn lời giải tức thì cho bài luyện tập này.
                    </p>
                  </div>
                )
              ) : (
                <div className="q-check-row">
                  <button
                    type="button"
                    className="q-btn check"
                    onClick={() => void checkAnswer(currentQ.id)}
                    disabled={checking || !hasAnswer(answers[currentQ.id])}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M9 11l3 3L22 4" />
                      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                    </svg>
                    {checking ? 'Đang kiểm tra…' : 'Kiểm tra đáp án'}
                  </button>
                  <small>Chế độ luyện tập: kiểm tra đáp án ngay. Câu đã kiểm tra sẽ được khoá.</small>
                </div>
              ))}
          </motion.div>

          <div className="q-nav">
            <button
              type="button"
              className="q-btn prev"
              onClick={() => goTo(currentIdx - 1)}
              disabled={currentIdx === 0}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>Câu trước</span>
            </button>

            {submitError && (
              <div className="exam-submit-error sf-alert" role="alert">
                {submitError}
              </div>
            )}

            {currentIdx < totalQuestions - 1 ? (
              <button type="button" className="q-btn next" onClick={() => goTo(currentIdx + 1)}>
                <span>Câu tiếp theo</span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="q-btn submit"
                onClick={requestSubmit}
                disabled={submitting}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>{submitting ? 'Đang chấm điểm...' : 'Nộp bài thi'}</span>
              </button>
            )}
          </div>

          {isChoice && (
            <div className="q-shortcuts" aria-hidden="true">
              <kbd className="sf-kbd">A</kbd>–<kbd className="sf-kbd">D</kbd> chọn đáp án
              <span style={{ opacity: 0.5 }}>·</span>
              <kbd className="sf-kbd">←</kbd>
              <kbd className="sf-kbd">→</kbd> chuyển câu
              <span style={{ opacity: 0.5 }}>·</span>
              <kbd className="sf-kbd">F</kbd> đánh dấu
            </div>
          )}
        </div>

        <aside className="palette q-palette" aria-label="Danh sách câu hỏi">
          <div className="palette-head">
            <b>Danh sách câu hỏi</b>
            <span>
              {answeredCount}/{totalQuestions}
            </span>
          </div>

          {flags.size > 0 && (
            <button
              type="button"
              className="palette-filter"
              aria-pressed={flaggedOnly}
              onClick={() => setFlaggedOnly((v) => !v)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M4 22V4a1 1 0 0 1 1-1h12l-2.5 4.5L17 12H5" />
              </svg>
              {flaggedOnly ? 'Hiện tất cả câu' : `Chỉ câu đánh dấu (${flags.size})`}
            </button>
          )}
          <div className="palette-grid">
            {visibleIndexes.map((idx) => {
              const q = attempt.questions[idx];
              const isAnswered = hasAnswer(answers[q.id]);
              const isCurrent = idx === currentIdx;
              const isMarked = flags.has(q.id);
              const verdict = checked[q.id] ? (checked[q.id].correct ? 'right' : 'wrong') : undefined;
              return (
                <button
                  type="button"
                  key={q.id}
                  aria-label={`Câu hỏi ${idx + 1}: ${isAnswered ? 'Đã trả lời' : 'Chưa làm'}${isMarked ? ', đã đánh dấu xem lại' : ''}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  data-flag={isMarked || undefined}
                  data-verdict={verdict}
                  className={`palette-num ${isAnswered ? 'done' : ''} ${isCurrent ? 'current' : ''}`}
                  onClick={() => goTo(idx)}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="palette-legend" aria-hidden="true">
            <span>
              <i className="done" /> Đã làm
            </span>
            <span>
              <i className="current" /> Đang xem
            </span>
            <span>
              <i /> Chưa làm
            </span>
            <span>
              <i className="flag" /> Xem lại
            </span>
          </div>

          {submitError && (
            <div className="exam-submit-error" style={{ marginTop: 14, textAlign: 'center' }}>
              {submitError}
            </div>
          )}
          <button
            type="button"
            className="palette-submit"
            onClick={requestSubmit}
            disabled={submitting}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>{submitting ? 'Đang chấm điểm...' : 'Nộp bài thi'}</span>
          </button>
        </aside>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        role="alertdialog"
        labelledBy="confirm-submit-title"
        describedBy="confirm-submit-desc"
        showCloseButton={false}
      >
        <h2
          id="confirm-submit-title"
          style={{
            margin: 0,
            fontSize: 19,
            fontWeight: 850,
            letterSpacing: '-0.02em',
            color: 'var(--ux-ink)',
          }}
        >
          Nộp bài thi ngay?
        </h2>
        <p
          id="confirm-submit-desc"
          style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--ux-ink-2)' }}
        >
          {unansweredCount > 0
            ? `Bạn còn ${unansweredCount} câu chưa trả lời. Sau khi nộp sẽ không thể sửa đáp án.`
            : 'Bạn đã trả lời tất cả câu hỏi. Sau khi nộp sẽ không thể sửa đáp án.'}
          {flags.size > 0 && ` Còn ${flags.size} câu bạn đánh dấu để xem lại.`}
        </p>
        <div className="confirm-stats">
          <div>
            <b style={{ color: 'var(--ux-mint)' }}>{answeredCount}</b>
            <span>Đã trả lời</span>
          </div>
          <div>
            <b style={{ color: unansweredCount ? 'var(--ux-warn)' : 'var(--ux-ink-3)' }}>
              {unansweredCount}
            </b>
            <span>Chưa trả lời</span>
          </div>
        </div>
        <div className="confirm-actions">
          <button type="button" className="q-btn" autoFocus onClick={() => setConfirmOpen(false)}>
            Tiếp tục làm bài
          </button>
          <button
            type="button"
            className="q-btn submit"
            onClick={() => {
              setConfirmOpen(false);
              void handleSubmit();
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            Nộp bài
          </button>
        </div>
      </Modal>
    </div>
  );
}
