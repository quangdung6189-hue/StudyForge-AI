'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion } from 'motion/react';
import { ReducedMotionConfig, spring, useTempoTransition } from '@animate-ui/react/utils/motion';
import { QuizSettingsModal, parseQuizClientMeta, type ClientQuizSettings } from '@/components/lucian/QuizSettingsModal';
import { useFeedback } from '@/components/ui/Feedback';
import { ShareDialog } from '@/components/ui/ShareDialog';
import './quizzes.css';

const FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'published', label: 'Đã phát hành' },
  { id: 'draft', label: 'Bản nháp' },
] as const;

type QuizItem = {
  id: string;
  title: string;
  description?: string | null;
  cleanDescription?: string | null;
  mode?: 'exam' | 'practice';
  allowReview?: boolean;
  quizSettings?: Partial<ClientQuizSettings> | null;
  isPublished: boolean;
  shareCode?: string | null;
  durationMinutes?: number | null;
  opensAt?: string | null;
  deadline?: string | null;
  maxAttempts?: number | null;
};

function QuizzesListContent() {
  const searchParams = useSearchParams();
  const highlightedId = searchParams.get('id');
  const { toast, confirm } = useFeedback();
  const [quizzes, setQuizzes] = useState<QuizItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [customQuiz, setCustomQuiz] = useState<QuizItem | null>(null);
  const [shareQuiz, setShareQuiz] = useState<{ code: string; title: string } | null>(null);
  const tabGlide = useTempoTransition(spring.selection);

  const fetchQuizzes = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/quizzes', { signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message ?? 'Chưa tải được ngân hàng đề.');
      setQuizzes(data.items || []);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchQuizzes(controller.signal);
    return () => controller.abort();
  }, [fetchQuizzes]);

  useEffect(() => {
    if (!highlightedId || loading) return;
    const el = document.querySelector<HTMLElement>(`[data-quiz-id="${highlightedId}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlightedId, loading, quizzes.length]);

  const copyToClipboard = (code: string) => {
    navigator.clipboard.writeText(code).then(() => {
      setCopiedCode(code);
      toast(`Đã sao chép mã ${code}.`, 'success');
      setTimeout(() => setCopiedCode(null), 2000);
    }).catch(() => {
      toast('Không sao chép được mã thi.', 'danger');
    });
  };

  const duplicateQuiz = async (quiz: QuizItem) => {
    if (busyId) return;
    setBusyId(quiz.id);
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message ?? 'Chưa nhân bản được đề thi.');
      toast(`Đã nhân bản "${quiz.title}" thành bản nháp mới.`, 'success');
      await fetchQuizzes();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const deleteQuiz = async (quiz: QuizItem) => {
    if (busyId) return;
    const ok = await confirm({
      title: `Xoá đề “${quiz.title}”?`,
      message: 'Đề thi và các câu hỏi gắn riêng với đề sẽ bị xoá vĩnh viễn.',
      confirmLabel: 'Xoá đề thi',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(quiz.id);
    try {
      const res = await fetch(`/api/quizzes/${quiz.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message ?? 'Chưa xoá được đề thi.');
      setQuizzes((prev) => prev.filter((item) => item.id !== quiz.id));
      toast(`Đã xoá đề “${quiz.title}”.`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const filteredQuizzes = useMemo(() => {
    const q = search.toLowerCase().trim();
    return quizzes.filter((quiz) => {
      const matchSearch =
        !q ||
        quiz.title.toLowerCase().includes(q) ||
        Boolean(quiz.shareCode && quiz.shareCode.toLowerCase().includes(q));
      const matchFilter =
        filter === 'all' || (filter === 'published' ? quiz.isPublished : !quiz.isPublished);
      return matchSearch && matchFilter;
    });
  }, [quizzes, search, filter]);

  const counts = useMemo(
    () => ({
      all: quizzes.length,
      published: quizzes.filter((q) => q.isPublished).length,
      draft: quizzes.filter((q) => !q.isPublished).length,
    }),
    [quizzes],
  );

  return (
    <div className="ux qz-studio" style={{ padding: '8px 12px 48px' }}>
      <div className="qz-header">
        <div className="qz-title-group">
          <span className="qz-eyebrow">NGÂN HÀNG ĐỀ</span>
          <h1>Ngân hàng câu hỏi & Đề thi</h1>
          <p>Quản lý các bộ đề đã tạo, xuất bản bài thi và chia sẻ mã tham gia cho học sinh.</p>
        </div>
        <Link href="/quizzes/create" className="qz-create-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Tạo đề kiểm tra mới
        </Link>
      </div>

      <div className="qz-toolbar">
        <div className="qz-search-wrap">
          <svg className="qz-search-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className="qz-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && search) {
                e.preventDefault();
                setSearch('');
              }
            }}
            placeholder="Tìm theo tên đề thi hoặc mã tham gia…"
            aria-label="Tìm kiếm đề thi"
            aria-keyshortcuts="/"
            data-hotkey="/"
          />
          <span className="qz-search-tail">
            {search ? (
              <button
                type="button"
                className="qz-search-clear"
                onClick={() => setSearch('')}
                aria-label="Xóa từ khóa tìm kiếm"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            ) : (
              <kbd className="sf-kbd" aria-hidden="true">/</kbd>
            )}
          </span>
        </div>

        <ReducedMotionConfig>
          <div className="qz-tabs" role="tablist" aria-label="Lọc trạng thái đề thi">
            {FILTERS.map((item) => {
              const selected = filter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`qz-tab${selected ? ' active' : ''}`}
                  onClick={() => setFilter(item.id)}
                >
                  {selected && (
                    <motion.span
                      layoutId="qz-tab-hl"
                      className="qz-tab-hl"
                      transition={tabGlide}
                      aria-hidden="true"
                    />
                  )}
                  <span className="qz-tab-label">
                    {item.label}
                    <span className="qz-tab-count">{counts[item.id]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </ReducedMotionConfig>
      </div>

      {error && (
        <div
          className="sf-alert"
          role="alert"
          style={{
            padding: '16px',
            borderRadius: '12px',
            background: 'color-mix(in srgb, var(--ux-danger) 10%, var(--ux-surface))',
            color: 'var(--ux-danger)',
            border: '1px solid var(--ux-danger)',
            marginBottom: '20px',
          }}
        >
          {error}{' '}
          <button
            type="button"
            style={{
              marginLeft: '10px',
              textDecoration: 'underline',
              background: 'transparent',
              border: 0,
              color: 'inherit',
              cursor: 'pointer',
              fontWeight: 700,
            }}
            onClick={() => void fetchQuizzes()}
          >
            Thử tải lại
          </button>
        </div>
      )}

      {loading ? (
        <div className="qz-grid" role="status" aria-label="Đang tải danh sách ngân hàng đề thi">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="qz-skel-card" aria-hidden="true">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <div className="sf-skel" style={{ width: 96, height: 22, borderRadius: 999 }} />
                <div className="sf-skel" style={{ width: 54, height: 16 }} />
              </div>
              <div className="sf-skel" style={{ width: '78%', height: 20 }} />
              <div className="sf-skel" style={{ width: '56%', height: 14, opacity: 0.7 }} />
              <div className="sf-skel" style={{ height: 42, borderRadius: 12, opacity: 0.6 }} />
              <div style={{ display: 'flex', gap: 10, marginTop: 'auto' }}>
                <div className="sf-skel" style={{ flex: 1, height: 42, borderRadius: 12 }} />
                <div className="sf-skel" style={{ width: 104, height: 42, borderRadius: 12 }} />
              </div>
            </div>
          ))}
        </div>
      ) : filteredQuizzes.length === 0 ? (
        <div className="qz-empty">
          <div className="qz-empty-ic">
            {search ? (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                <line x1="8.5" y1="11" x2="13.5" y2="11" />
              </svg>
            ) : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <line x1="8" y1="10" x2="16" y2="10" />
                <line x1="8" y1="14" x2="13" y2="14" />
              </svg>
            )}
          </div>
          <b style={{ fontSize: '16px', color: 'var(--ux-ink)', display: 'block', marginBottom: '6px' }}>
            {search ? 'Không tìm thấy đề thi phù hợp' : 'Chưa có đề thi nào trong ngân hàng'}
          </b>
          <p style={{ fontSize: '13px', color: 'var(--ux-ink-3)', margin: '0 0 16px' }}>
            {search
              ? 'Hãy thử tìm kiếm với từ khóa khác hoặc xóa bộ lọc.'
              : 'Hãy tạo đề thi mới bằng AI từ tài liệu học tập của bạn.'}
          </p>
          <Link href="/quizzes/create" className="qz-create-btn" style={{ display: 'inline-flex' }}>
            Tạo đề kiểm tra mới
          </Link>
        </div>
      ) : (
        <div className="qz-grid sf-stagger" key={`${filter}-${search ? 'q' : ''}`}>
          {filteredQuizzes.map((quiz) => {
            const meta = parseQuizClientMeta(quiz);
            const isPractice = meta.mode === 'practice';
            const displayDesc = meta.cleanDescription || 'Bài kiểm tra ôn tập và đánh giá kiến thức.';
            const duration = quiz.durationMinutes ?? 15;
            const isHighlighted = highlightedId === quiz.id;
            const qzSet = meta.quizSettings;
            const hasSettingNotes =
              qzSet.passingScore !== 50 || !qzSet.shuffleQuestions || !qzSet.shuffleOptions;
            return (
              <div
                key={quiz.id}
                data-quiz-id={quiz.id}
                className={`qz-card sf-spot${isHighlighted ? ' is-highlighted' : ''}`}
              >
                <div className="qz-card-head">
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={quiz.isPublished ? 'badge-pub' : 'badge-draft'}>
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: quiz.isPublished ? 'var(--ux-mint)' : 'var(--ux-ink-3)',
                        }}
                      />
                      {quiz.isPublished ? 'Đã phát hành' : 'Bản nháp'}
                    </span>
                    {quiz.isPublished && (
                      <span className={isPractice ? 'badge-practice' : 'badge-exam'}>
                        {isPractice ? (
                          <>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                              <path d="M21 3v5h-5" />
                            </svg>
                            Luyện tập
                          </>
                        ) : (
                          <>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="3" y="4" width="18" height="16" rx="2" />
                              <line x1="8" y1="10" x2="16" y2="10" />
                              <line x1="8" y1="14" x2="13" y2="14" />
                            </svg>
                            Bài kiểm tra
                          </>
                        )}
                      </span>
                    )}
                    {quiz.isPublished && qzSet.examSecurity && (
                      <span className="badge-sec" title="Bật bảo mật chống quay cóp">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        </svg>
                        Chống quay cóp
                      </span>
                    )}
                  </div>
                  <span className="qz-duration">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                    {duration >= 1440 ? 'Tự do' : `${duration} phút`}
                  </span>
                </div>

                <div>
                  <h3 className="qz-name" title={quiz.title}>{quiz.title}</h3>
                  <p className="qz-desc">{displayDesc}</p>
                </div>

                {quiz.shareCode && (
                  <div className="share-pill">
                    <span>
                      Mã thi: <b className="share-pill-code">{quiz.shareCode}</b>
                    </span>
                    <button
                      type="button"
                      className="share-pill-btn"
                      data-copied={copiedCode === quiz.shareCode}
                      onClick={() => copyToClipboard(quiz.shareCode!)}
                      title="Sao chép mã đề thi"
                    >
                      {copiedCode === quiz.shareCode ? (
                        <span key="copied" className="sf-title-swap" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          Đã chép!
                        </span>
                      ) : (
                        <span key="copy" className="sf-title-swap" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                          </svg>
                          Sao chép mã
                        </span>
                      )}
                    </button>
                  </div>
                )}

                {(quiz.maxAttempts || quiz.opensAt || quiz.deadline || hasSettingNotes) && (
                  <div className="qz-limits">
                    {quiz.opensAt && <span>Mở: {new Date(quiz.opensAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                    {quiz.deadline && <span>Đóng: {new Date(quiz.deadline).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                    {quiz.maxAttempts && <span>Tối đa {quiz.maxAttempts} lượt</span>}
                    {qzSet.passingScore !== 50 && <span>Đạt ≥ {qzSet.passingScore}%</span>}
                    {!qzSet.shuffleQuestions && <span>Giữ thứ tự câu</span>}
                    {!qzSet.shuffleOptions && <span>Giữ thứ tự đáp án</span>}
                  </div>
                )}

                <div className="qz-card-tools">
                  {quiz.isPublished && quiz.shareCode && (
                    <button
                      type="button"
                      className="qz-tool"
                      onClick={() => setShareQuiz({ code: quiz.shareCode!, title: quiz.title })}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="7" height="7" rx="1" />
                        <rect x="14" y="3" width="7" height="7" rx="1" />
                        <rect x="3" y="14" width="7" height="7" rx="1" />
                        <path d="M14 14h3v3M21 14v7h-7" />
                      </svg>
                      Chia sẻ QR
                    </button>
                  )}
                  {quiz.isPublished && (
                    <Link className="qz-tool" href={`/quizzes/${quiz.id}/analytics`}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 21h18" />
                        <rect x="5" y="11" width="3" height="7" />
                        <rect x="10.5" y="7" width="3" height="11" />
                        <rect x="16" y="13" width="3" height="5" />
                      </svg>
                      Thống kê
                    </Link>
                  )}
                  <Link className="qz-tool" href={`/quizzes/${quiz.id}/print`}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 9V2h12v7" />
                      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                      <rect x="6" y="14" width="12" height="8" />
                    </svg>
                    In · Word
                  </Link>
                  <button
                    type="button"
                    className="qz-tool"
                    disabled={busyId === quiz.id}
                    onClick={() => void duplicateQuiz(quiz)}
                  >
                    Nhân bản
                  </button>
                  <button
                    type="button"
                    className="qz-tool danger"
                    disabled={busyId === quiz.id}
                    onClick={() => void deleteQuiz(quiz)}
                  >
                    Xóa
                  </button>
                </div>

                <div className="qz-card-foot">
                  {quiz.shareCode && (
                    <Link href={`/quizzes/take?code=${quiz.shareCode}`} className="qz-btn-take">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                      {isPractice ? 'Luyện tập' : 'Làm bài thi'}
                    </Link>
                  )}
                  {quiz.isPublished ? (
                    <button
                      type="button"
                      className="qz-btn-edit"
                      onClick={() => setCustomQuiz(quiz)}
                      title="Tùy chỉnh chế độ bài thi hoặc bài luyện tập, chỉnh sửa thông tin"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                      </svg>
                      Tùy chỉnh
                    </button>
                  ) : (
                    <Link
                      href={`/quizzes/create?quizId=${quiz.id}`}
                      className="qz-btn-edit"
                      title="Biên soạn tiếp đề thi"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                        <path d="m15 5 4 4" />
                      </svg>
                      Biên soạn
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {shareQuiz && (
        <ShareDialog code={shareQuiz.code} title={shareQuiz.title} onClose={() => setShareQuiz(null)} />
      )}

      {customQuiz && (
        <QuizSettingsModal
          quiz={customQuiz}
          onClose={() => setCustomQuiz(null)}
          onSaved={() => {
            setCustomQuiz(null);
            void fetchQuizzes();
          }}
        />
      )}
    </div>
  );
}

export default function QuizzesListPage() {
  return (
    <Suspense
      fallback={
        <div className="ux qz-studio" style={{ padding: '8px 12px 48px' }}>
          <div className="sf-skel" style={{ height: 220, borderRadius: 18 }} />
        </div>
      }
    >
      <QuizzesListContent />
    </Suspense>
  );
}
