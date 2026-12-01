'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import type { QuizSettingsConfig } from '@studyforge/contracts';
import { useFeedback } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';

export type ClientQuizSettings = QuizSettingsConfig;

export const DEFAULT_CLIENT_QUIZ_SETTINGS: ClientQuizSettings = {
  shuffleQuestions: true,
  shuffleOptions: true,
  examSecurity: false,
  antiCheatMaxViolations: 0,
  passingScore: 50,
  showInstantExplanation: true,
};

const SETTINGS_PREFIX = '[settings:';

function findSettingsBlock(raw: string): { start: number; end: number; json: string } | null {
  const start = raw.indexOf(SETTINGS_PREFIX);
  if (start === -1) return null;
  const braceStart = raw.indexOf('{', start + SETTINGS_PREFIX.length);
  if (braceStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const closeBracket = raw.indexOf(']', i + 1);
        if (closeBracket === -1) return null;
        return {
          start,
          end: closeBracket + 1,
          json: raw.slice(braceStart, i + 1),
        };
      }
    }
  }
  return null;
}

export function stripQuizDisplayMetadata(raw?: string | null): string {
  if (!raw) return '';
  let text = raw.replace(/\[mode:(?:practice|exam)\]\s*/gi, '');
  let block = findSettingsBlock(text);
  while (block) {
    text = `${text.slice(0, block.start)} ${text.slice(block.end)}`;
    block = findSettingsBlock(text);
  }
  return text.replace(/\s{2,}/g, ' ').trim();
}

export function parseQuizClientMeta(quiz: {
  description?: string | null;
  cleanDescription?: string | null;
  mode?: 'exam' | 'practice';
  isPracticeMode?: boolean;
  quizSettings?: Partial<ClientQuizSettings> | null;
}): {
  mode: 'exam' | 'practice';
  cleanDescription: string;
  quizSettings: ClientQuizSettings;
} {
  const rawDesc = quiz?.description || '';
  const isPractice =
    quiz?.mode === 'practice' ||
    quiz?.isPracticeMode === true ||
    /\[mode:practice\]/i.test(rawDesc);

  let parsedFromDesc: Partial<ClientQuizSettings> = {};
  const block = findSettingsBlock(rawDesc);
  if (block) {
    try {
      const candidate = JSON.parse(block.json);
      if (candidate && typeof candidate === 'object') {
        parsedFromDesc = candidate as Partial<ClientQuizSettings>;
      }
    } catch {
      // Ignore malformed legacy tag and fall back to defaults
    }
  }

  const merged = {
    ...DEFAULT_CLIENT_QUIZ_SETTINGS,
    ...parsedFromDesc,
    ...(quiz?.quizSettings ?? {}),
  };

  const passingScore = Math.max(
    10,
    Math.min(100, Math.round(Number(merged.passingScore) || DEFAULT_CLIENT_QUIZ_SETTINGS.passingScore)),
  );
  const antiCheatMaxViolations = Math.max(
    0,
    Math.min(20, Math.round(Number(merged.antiCheatMaxViolations) || 0)),
  );

  const cleanDescription =
    typeof quiz?.cleanDescription === 'string'
      ? stripQuizDisplayMetadata(quiz.cleanDescription)
      : stripQuizDisplayMetadata(rawDesc);

  return {
    mode: isPractice ? 'practice' : 'exam',
    cleanDescription,
    quizSettings: {
      shuffleQuestions: merged.shuffleQuestions !== false,
      shuffleOptions: merged.shuffleOptions !== false,
      examSecurity: Boolean(merged.examSecurity),
      antiCheatMaxViolations,
      passingScore,
      showInstantExplanation: merged.showInstantExplanation !== false,
    },
  };
}

/** ISO → value for <input type="datetime-local"> in the viewer's local time. */
const toLocalInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export interface QuizSettingsModalQuiz {
  id: string;
  title: string;
  description?: string | null;
  cleanDescription?: string | null;
  mode?: 'exam' | 'practice';
  isPracticeMode?: boolean;
  shareCode?: string | null;
  durationMinutes?: number | null;
  allowReview?: boolean;
  opensAt?: string | null;
  deadline?: string | null;
  maxAttempts?: number | null;
  quizSettings?: Partial<ClientQuizSettings> | null;
}

interface QuizSettingsModalProps {
  quiz: QuizSettingsModalQuiz;
  onClose: () => void;
  onSaved: () => void;
}

const VIOLATION_PRESETS = [
  { value: 0, label: 'Chỉ cảnh báo & ghi nhận' },
  { value: 1, label: '1 lần — Tự động nộp bài' },
  { value: 3, label: '3 lần — Tự động nộp bài' },
  { value: 5, label: '5 lần — Tự động nộp bài' },
];

export function QuizSettingsModal({ quiz, onClose, onSaved }: QuizSettingsModalProps) {
  const initialMeta = parseQuizClientMeta(quiz);

  const [mode, setMode] = useState<'exam' | 'practice'>(initialMeta.mode);
  const [title, setTitle] = useState(quiz.title || '');
  const [desc, setDesc] = useState(initialMeta.cleanDescription);
  const duration = quiz.durationMinutes || 15;
  const [unlimited, setUnlimited] = useState(duration >= 1440);
  const [durationMinutes, setDurationMinutes] = useState(duration >= 1440 ? 15 : duration);
  const [allowReview, setAllowReview] = useState(quiz.allowReview !== undefined ? quiz.allowReview : true);
  const [shuffleQuestions, setShuffleQuestions] = useState(initialMeta.quizSettings.shuffleQuestions);
  const [shuffleOptions, setShuffleOptions] = useState(initialMeta.quizSettings.shuffleOptions);
  const [passingScore, setPassingScore] = useState(initialMeta.quizSettings.passingScore);
  const [showInstantExplanation, setShowInstantExplanation] = useState(
    initialMeta.quizSettings.showInstantExplanation,
  );
  const [examSecurity, setExamSecurity] = useState(initialMeta.quizSettings.examSecurity);
  const [antiCheatMaxViolations, setAntiCheatMaxViolations] = useState(
    initialMeta.quizSettings.antiCheatMaxViolations,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [opensAt, setOpensAt] = useState(toLocalInput(quiz.opensAt));
  const [closesAt, setClosesAt] = useState(toLocalInput(quiz.deadline));
  const [maxAttempts, setMaxAttempts] = useState<string>(quiz.maxAttempts ? String(quiz.maxAttempts) : '');
  const { confirm, toast } = useFeedback();

  const violationChoices = VIOLATION_PRESETS.some((p) => p.value === antiCheatMaxViolations)
    ? VIOLATION_PRESETS
    : [
        ...VIOLATION_PRESETS,
        {
          value: antiCheatMaxViolations,
          label: `${antiCheatMaxViolations} lần — Tự động nộp bài`,
        },
      ].sort((a, b) => a.value - b.value);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    const normalizedPassing = Math.max(10, Math.min(100, Math.round(Number(passingScore) || 50)));
    const normalizedViolations = Math.max(0, Math.min(20, Math.round(Number(antiCheatMaxViolations) || 0)));

    try {
      const res = await fetch(`/api/quizzes/${quiz.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || quiz.title,
          description: desc.trim(),
          mode,
          durationMinutes: unlimited ? 1440 : Number(durationMinutes) || 15,
          allowReview,
          opensAt: opensAt ? new Date(opensAt).toISOString() : null,
          deadline: closesAt ? new Date(closesAt).toISOString() : null,
          maxAttempts: maxAttempts ? Math.max(1, Math.min(50, Number(maxAttempts) || 1)) : null,
          quizSettings: {
            shuffleQuestions,
            shuffleOptions,
            examSecurity,
            antiCheatMaxViolations: normalizedViolations,
            passingScore: normalizedPassing,
            showInstantExplanation,
          },
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(data.error?.message || 'Chưa lưu được tùy chỉnh.');
      toast('Đã lưu tuỳ chỉnh đề thi.', 'success');
      onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu tùy chỉnh đề thi.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnpublish = async () => {
    if (
      !(await confirm({
        title: 'Chuyển đề về bản nháp?',
        message: 'Học sinh sẽ tạm thời không vào được phòng thi này cho đến khi bạn xuất bản lại.',
        confirmLabel: 'Chuyển về nháp',
        tone: 'danger',
      }))
    )
      return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublished: false }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: { message?: string } };
        throw new Error(data.error?.message || 'Chưa chuyển được về bản nháp.');
      }
      onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Lỗi chuyển về bản nháp.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      labelledBy="custom-modal-title"
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      showCloseButton={false}
      className="qz-modal"
    >
      <div className="qz-modal-head">
        <div>
          <h2 id="custom-modal-title">Tùy chỉnh đề thi</h2>
          <span style={{ fontSize: '12px', color: 'var(--ux-ink-3)' }}>
            Mã thi: {quiz.shareCode || 'Chưa có'}
          </span>
        </div>
        <button
          type="button"
          className="qz-modal-close"
          onClick={onClose}
          disabled={saving}
          aria-label="Đóng"
        >
          ✕
        </button>
      </div>

      <div className="qz-modal-body">
        {error && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '12px',
              background: 'color-mix(in srgb, var(--ux-danger) 12%, var(--ux-surface))',
              color: 'var(--ux-danger)',
              border: '1px solid var(--ux-danger)',
              fontSize: '13px',
            }}
          >
            {error}
          </div>
        )}

        {/* Chọn chế độ */}
        <div className="qz-form-group">
          <span className="qz-form-label">Chế độ bài thi</span>
          <div className="qz-mode-grid">
            <button
              type="button"
              className={`qz-mode-card${mode === 'exam' ? ' active' : ''}`}
              onClick={() => setMode('exam')}
            >
              <span className="qz-mode-title">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <line x1="8" y1="10" x2="16" y2="10" />
                  <line x1="8" y1="14" x2="13" y2="14" />
                </svg>
                Bài kiểm tra
              </span>
              <span className="qz-mode-desc">
                Thi chính thức, tính giờ nghiêm ngặt, hỗ trợ bảo mật phòng thi chống quay cóp.
              </span>
            </button>

            <button
              type="button"
              className={`qz-mode-card${mode === 'practice' ? ' active' : ''}`}
              onClick={() => setMode('practice')}
            >
              <span className="qz-mode-title">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                  <path d="M21 3v5h-5" />
                </svg>
                Bài luyện tập
              </span>
              <span className="qz-mode-desc">
                <strong>Được làm đi làm lại nhiều lần</strong>, xem ngay giải thích chi tiết và trích dẫn để ôn tập.
              </span>
            </button>
          </div>
        </div>

        {/* Tên đề thi */}
        <div className="qz-form-group">
          <label className="qz-form-label" htmlFor="custom-title">
            Tên bài kiểm tra / luyện tập
          </label>
          <input
            id="custom-title"
            className="qz-form-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nhập tên bài thi…"
          />
        </div>

        {/* Mô tả */}
        <div className="qz-form-group">
          <label className="qz-form-label" htmlFor="custom-desc">
            Mô tả hoặc hướng dẫn làm bài
          </label>
          <textarea
            id="custom-desc"
            className="qz-form-textarea"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Nhập mô tả đề thi…"
          />
        </div>

        {/* Thời gian làm bài */}
        <div className="qz-form-group">
          <label className="qz-form-label" htmlFor="custom-duration">
            Thời gian làm bài (phút)
          </label>
          <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              id="custom-duration"
              type="number"
              min="1"
              max="1440"
              className="qz-form-input"
              style={{ width: '120px' }}
              disabled={unlimited}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Math.max(1, Number(e.target.value) || 15))}
            />
            <label className="qz-checkbox-label">
              <input
                type="checkbox"
                checked={unlimited}
                onChange={(e) => setUnlimited(e.target.checked)}
              />
              <span>Không giới hạn thời gian (Tự do làm bài)</span>
            </label>
          </div>
        </div>

        {/* Trộn đề & Chấm điểm */}
        <div className="qz-section-card">
          <div className="qz-section-head">
            <div>
              <span className="qz-section-title">Trộn đề &amp; Chấm điểm</span>
              <p className="qz-section-sub">
                Áp dụng thống nhất cho cả bài kiểm tra và bài luyện tập.
              </p>
            </div>
          </div>

          <div className="qz-switch-list">
            <label className="qz-switch-row" htmlFor="custom-shuffle-questions">
              <span className="qz-switch-text">
                <strong>Đảo thứ tự câu hỏi</strong>
                <small>Mỗi thí sinh nhận một thứ tự câu hỏi riêng theo mã phiên làm bài.</small>
              </span>
              <input
                id="custom-shuffle-questions"
                type="checkbox"
                role="switch"
                className="qz-switch"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
              />
            </label>

            <label className="qz-switch-row" htmlFor="custom-shuffle-options">
              <span className="qz-switch-text">
                <strong>Đảo thứ tự đáp án (A/B/C/D)</strong>
                <small>Tự động trộn vị trí các phương án lựa chọn để hạn chế nhìn bài.</small>
              </span>
              <input
                id="custom-shuffle-options"
                type="checkbox"
                role="switch"
                className="qz-switch"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
              />
            </label>

            {mode === 'practice' && (
              <label className="qz-switch-row" htmlFor="custom-instant-explanation">
                <span className="qz-switch-text">
                  <strong>Hiện lời giải chi tiết ngay sau khi kiểm tra từng câu</strong>
                  <small>Hiển thị giải thích và trích dẫn nguồn ngay khi bấm Kiểm tra đáp án.</small>
                </span>
                <input
                  id="custom-instant-explanation"
                  type="checkbox"
                  role="switch"
                  className="qz-switch"
                  checked={showInstantExplanation}
                  onChange={(e) => setShowInstantExplanation(e.target.checked)}
                />
              </label>
            )}
          </div>

          <div className="qz-inline-grid">
            <label className="qz-inline-field" htmlFor="custom-passing-score">
              <span>Ngưỡng điểm đạt (%)</span>
              <input
                id="custom-passing-score"
                type="number"
                min={10}
                max={100}
                className="qz-form-input"
                value={passingScore}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val)) {
                    setPassingScore(Math.max(10, Math.min(100, val)));
                  }
                }}
              />
              <small>Từ 10% đến 100% (mặc định 50%)</small>
            </label>
          </div>

          <label className="qz-checkbox-label" style={{ marginTop: 4 }}>
            <input
              type="checkbox"
              checked={allowReview}
              onChange={(e) => setAllowReview(e.target.checked)}
            />
            <span>Cho phép học sinh xem lại đáp án và lời giải chi tiết sau khi nộp bài</span>
          </label>
        </div>

        {/* Bảo mật phòng thi (Chống quay cóp) */}
        <div className={`qz-section-card qz-security-box${mode === 'exam' ? ' is-highlighted' : ''}`}>
          <div className="qz-section-head">
            <div>
              <span className="qz-section-title">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                Bảo mật phòng thi (Chống quay cóp)
              </span>
              <p className="qz-section-sub">
                Khóa sao chép/cắt/dán, chuột phải, chọn văn bản đề bài, phím tắt in &amp; DevTools; gắn watermark và tự mở khóa 100% ngay khi nộp bài.
              </p>
            </div>
            {mode === 'exam' && (
              <span className="qz-sec-pill">Khuyên dùng cho bài kiểm tra</span>
            )}
          </div>

          <label className="qz-switch-row" htmlFor="custom-exam-security">
            <span className="qz-switch-text">
              <strong>Bật chế độ bảo mật chống quay cóp</strong>
              <small>
                Theo dõi chuyển tab/rời cửa sổ và chèn watermark định danh trong suốt thời gian làm bài.
              </small>
            </span>
            <input
              id="custom-exam-security"
              type="checkbox"
              role="switch"
              className="qz-switch"
              checked={examSecurity}
              onChange={(e) => setExamSecurity(e.target.checked)}
            />
          </label>

          <label className="qz-inline-field" htmlFor="custom-anticheat-limit">
            <span>Giới hạn rời màn hình / chuyển tab</span>
            <select
              id="custom-anticheat-limit"
              className="qz-form-input"
              value={antiCheatMaxViolations}
              onChange={(e) => setAntiCheatMaxViolations(Number(e.target.value) || 0)}
            >
              {violationChoices.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <small>
              {examSecurity
                ? antiCheatMaxViolations > 0
                  ? `Tự động nộp bài khi thí sinh rời màn hình đủ ${antiCheatMaxViolations} lần.`
                  : 'Hiển thị cảnh báo và ghi nhận số lần chuyển tab vào kết quả.'
                : 'Áp dụng ngay khi bật chế độ bảo mật chống quay cóp ở trên.'}
            </small>
          </label>
        </div>

        {/* Lịch mở phòng & giới hạn lượt làm (kiểm tra ở máy chủ khi vào thi) */}
        <div className="qz-form-group">
          <span className="qz-form-label">Lịch mở phòng &amp; số lượt làm</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ux-ink-2)' }}>
              Mở phòng lúc
              <input
                className="qz-form-input"
                type="datetime-local"
                value={opensAt}
                onChange={(e) => setOpensAt(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ux-ink-2)' }}>
              Đóng phòng lúc
              <input
                className="qz-form-input"
                type="datetime-local"
                value={closesAt}
                min={opensAt || undefined}
                onChange={(e) => setClosesAt(e.target.value)}
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ux-ink-2)' }}>
              Số lượt tối đa
              <input
                className="qz-form-input"
                type="number"
                min={1}
                max={50}
                placeholder="Không giới hạn"
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(e.target.value)}
              />
            </label>
          </div>
          <small style={{ fontSize: 12, color: 'var(--ux-ink-3)' }}>
            Để trống nếu không giới hạn. Học sinh vào sớm hoặc dùng hết lượt sẽ nhận thông báo rõ ràng.
          </small>
        </div>

        {/* Chỉnh sửa câu hỏi trong Editor */}
        <div className="qz-form-group">
          <span className="qz-form-label">Nội dung câu hỏi</span>
          <Link href={`/quizzes/create?quizId=${quiz.id}`} className="qz-edit-link">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            <span>Chỉnh sửa các câu hỏi trong trình biên soạn →</span>
          </Link>
        </div>
      </div>

      <div className="qz-modal-foot">
        <button
          type="button"
          className="qz-btn-unpub"
          onClick={handleUnpublish}
          disabled={saving}
          title="Gỡ đề khỏi trạng thái phát hành để đưa về bản nháp"
        >
          Chuyển về bản nháp
        </button>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button type="button" className="qz-btn-cancel" onClick={onClose} disabled={saving}>
            Hủy
          </button>
          <button type="button" className="qz-btn-save" onClick={handleSave} disabled={saving}>
            {saving ? 'Đang lưu…' : 'Lưu tùy chỉnh'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
