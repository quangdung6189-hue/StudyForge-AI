// Lucian UX/UI Prompt #178 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#178
// StudyForge Editorial Command Center Dashboard with Quick Actions & Lucian #178 Bulk Selection Dock
'use client';

import React, { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  ReducedMotionConfig,
  scale as motionScale,
  spring,
  transition as motionTransition,
  useShouldReduceMotion,
  useTempoTransition,
} from '@animate-ui/react/utils/motion';
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number';
import { AppIcon } from '../layout/AppIcon';
import './dashboard.css';

export type DashboardDoc = {
  id: string;
  title: string;
  fileType?: string;
  status?: string;
  createdAt: string;
};

export type DashboardQuiz = {
  id: string;
  title: string;
  description?: string;
  durationMinutes?: number;
  isPublished?: boolean;
  shareCode?: string | null;
  createdAt?: string;
};

interface LucianDashboardProps {
  docs: DashboardDoc[];
  quizzes: DashboardQuiz[];
  greeting?: string;
  userName?: string;
  assignments?: { id: string; className: string; title: string; shareCode: string | null; dueAt: string | null; done: boolean }[];
  studyDue?: number;
  streak?: number;
}

const MORE_LINKS = [
  { href: '/bank', icon: 'bank' as const, title: 'Kho câu hỏi', desc: 'Gắn thẻ, lọc và ghép đề mới' },
  { href: '/classes', icon: 'classes' as const, title: 'Lớp học', desc: 'Giao bài, theo dõi nộp bài' },
  { href: '/history', icon: 'progress' as const, title: 'Tiến bộ', desc: 'Điểm theo thời gian, phần cần ôn' },
];

const emptySubscribe = () => () => {};

const dueLabel = (iso: string | null) => {
  if (!iso) return 'Không giới hạn';
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < 0) return 'Đã quá hạn';
  const h = Math.round(ms / 3_600_000);
  return h < 24 ? `Còn ${Math.max(1, h)} giờ` : `Còn ${Math.round(h / 24)} ngày`;
};

const QUICK_ACTIONS = [
  {
    href: '/documents',
    icon: 'documents' as const,
    title: 'Tải tài liệu mới',
    desc: 'Nhập PDF, Word (DOCX), TXT hoặc ảnh chụp đề thi.',
  },
  {
    href: '/quizzes/create',
    icon: 'create' as const,
    title: 'Biên soạn đề trực quan',
    desc: 'Sinh đề bằng AI, gõ công thức STEM và duyệt đáp án.',
  },
  {
    href: '/quizzes/take',
    icon: 'take' as const,
    title: 'Vào phòng thi qua mã',
    desc: 'Nhập mã tham gia để làm bài có đồng hồ máy chủ.',
  },
  {
    href: '/study',
    icon: 'study' as const,
    title: 'Ôn luyện Flashcard',
    desc: 'Luyện lặp lại ngắt quãng với đầy đủ giải thích.',
  },
];

export function LucianDashboard({ docs, quizzes, greeting, userName, assignments = [], studyDue = 0, streak = 0 }: LucianDashboardProps) {
  const todo = assignments.filter((a) => !a.done);
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const readyDocs = docs.filter((d) => d.status === 'ready');
  const publishedQuizzes = quizzes.filter((q) => q.isPublished);
  const [selectedDocs, setSelectedDocs] = useState<Set<string>>(new Set());
  const reduce = useShouldReduceMotion();
  const dockIn = useTempoTransition(spring.toast);
  const dockOut = useTempoTransition(motionTransition.dismiss);
  const dockFade = useTempoTransition(motionTransition.reveal);
  const firstName = userName?.trim().split(/\s+/).pop() ?? '';
  const readyRatio = docs.length ? Math.round((readyDocs.length / docs.length) * 100) : 0;

  const toggleSelectDoc = (id: string) => {
    setSelectedDocs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedDocs(new Set());
  };

  return (
    <div className="ux ld-container">
      {/* Welcome Card */}
      <div className="ld-welcome">
        <div className="ld-welcome-text">
          <div className="ld-status-rail">
            <span className="ld-status-dot" aria-hidden="true" />
            <span>Hệ thống sẵn sàng · Đọc chuẩn công thức STEM</span>
          </div>
          <h2>
            {greeting && firstName ? (
              <>
                {greeting}, <span className="sf-grad-text">{firstName}</span>
              </>
            ) : (
              'Bảng điều khiển học tập'
            )}
          </h2>
          <p>
            Quản lý tập trung tài liệu nguồn, ngân hàng câu hỏi đã đối chiếu trích dẫn và các phòng thi đang mở.
          </p>
          {docs.length > 0 && (
            <div className="ld-welcome-meter">
              <div
                className="ld-welcome-meter-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={readyRatio}
                aria-label="Tỷ lệ tài liệu sẵn sàng tạo đề"
              >
                <div className="ld-welcome-meter-fill" style={{ width: `${readyRatio}%` }} />
              </div>
              <span className="tabular">{readyRatio}% tài liệu sẵn sàng tạo đề</span>
            </div>
          )}
        </div>
        <div className="ld-welcome-actions">
          <Link href="/documents" className="ld-btn primary">
            <AppIcon name="documents" width="16" height="16" />
            <span>Tải tài liệu</span>
          </Link>
          <Link href="/quizzes/create" className="ld-btn">
            <AppIcon name="create" width="16" height="16" />
            <span>Tạo đề AI</span>
          </Link>
        </div>
      </div>

      {/* 4 Quick Action Cards */}
      <div className="ld-quick-grid sf-stagger" aria-label="Lối tắt thao tác nhanh">
        {QUICK_ACTIONS.map((item) => (
          <Link key={item.href} href={item.href} className="ld-quick-card sf-spot">
            <div className="ld-quick-top">
              <span className="ld-quick-ic" aria-hidden="true">
                <AppIcon name={item.icon} />
              </span>
              <svg className="ld-quick-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </div>
            <div>
              <strong>{item.title}</strong>
              <span>{item.desc}</span>
            </div>
          </Link>
        ))}
      </div>

      {(studyDue > 0 || assignments.length > 0 || streak > 0) && (
        <div className="ld-today sf-stagger" aria-label="Việc hôm nay">
          <Link href="/study" className="ld-today-card ld-today-due sf-spot">
            <div className="ld-section-title">Ôn tập hôm nay</div>
            <div className="ld-today-num">{studyDue}</div>
            <div className="ld-today-sub"><span>thẻ đến hạn</span>{streak > 0 && <span><b>{streak}</b> ngày liên tiếp</span>}</div>
          </Link>
          <section className="ld-today-card" aria-label="Bài được giao">
            <div className="ld-section-head" style={{ marginBottom: 0 }}>
              <div className="ld-section-title">Bài được giao {todo.length > 0 && <span className="ld-badge draft" style={{ marginLeft: 6 }}>{todo.length} chưa làm</span>}</div>
              <Link href="/classes" className="ld-section-link">Lớp học →</Link>
            </div>
            {assignments.length ? assignments.slice(0, 4).map((a) => (
              <Link key={a.id} href={a.shareCode ? `/quizzes/take?code=${a.shareCode}` : '/classes'} className="ld-assign">
                <div className="ld-assign-info"><b>{a.title}</b><span>{a.className} · {!mounted ? (a.dueAt ? 'Có hạn nộp' : 'Không giới hạn') : dueLabel(a.dueAt)}</span></div>
                <span className={`ld-badge ${a.done ? 'ok' : 'draft'}`}>{a.done ? 'Đã nộp' : 'Làm bài'}</span>
              </Link>
            )) : <p style={{ margin: 0, fontSize: 13, color: 'var(--ux-ink-3)' }}>Chưa có bài được giao. Tham gia lớp bằng mã giáo viên gửi.</p>}
          </section>
        </div>
      )}

      {/* Stat Cards */}
      <div className="ld-stats sf-stagger">
        {[
          { value: docs.length, label: 'Tài liệu đã tải lên', icon: 'documents' as const, tone: 'accent' },
          { value: readyDocs.length, label: 'Tài liệu sẵn sàng tạo đề', icon: 'check' as const, tone: 'mint' },
          { value: quizzes.length, label: 'Đề thi trong ngân hàng', icon: 'quizzes' as const, tone: 'sky' },
          { value: publishedQuizzes.length, label: 'Phòng thi đang phát hành', icon: 'take' as const, tone: 'warn' },
        ].map((stat, i) => (
          <div className="ld-stat" data-tone={stat.tone} key={stat.label}>
            <div>
              <CountingNumber className="ld-stat-val" number={stat.value} delay={120 + i * 70} inView />
              <div className="ld-stat-lbl">{stat.label}</div>
            </div>
            <div className="ld-stat-icon" aria-hidden="true">
              <AppIcon name={stat.icon} />
            </div>
          </div>
        ))}
      </div>

      <div className="ld-more sf-stagger" aria-label="Công cụ học tập">
        {MORE_LINKS.map((item) => (
          <Link key={item.href} href={item.href} className="ld-quick-card sf-spot" style={{ flexDirection: 'row', alignItems: 'center' }}>
            <span className="ld-quick-ic" aria-hidden="true"><AppIcon name={item.icon} /></span>
            <div style={{ flex: 1 }}><strong>{item.title}</strong><span>{item.desc}</span></div>
            <svg className="ld-quick-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>
          </Link>
        ))}
      </div>

      {/* Content Lists */}
      <div className="ld-sections sf-stagger">
        {/* Documents Section */}
        <section className="ld-section" aria-label="Tài liệu gần đây">
          <div className="ld-section-head">
            <div className="ld-section-title">Tài liệu gần đây</div>
            <Link href="/documents" className="ld-section-link">Xem tất cả →</Link>
          </div>
          <div className="ld-list">
            {docs.length === 0 ? (
              <div className="ld-empty">
                <span className="ld-empty-ic" aria-hidden="true">
                  <AppIcon name="documents" width="20" height="20" />
                </span>
                <span>Chưa có tài liệu nào. Hãy tải tệp PDF, Word hoặc ảnh chụp để hệ thống tách câu hỏi.</span>
                <Link href="/documents" className="ld-empty-cta">Tải tài liệu đầu tiên →</Link>
              </div>
            ) : (
              docs.slice(0, 5).map((doc) => {
                const isSelected = selectedDocs.has(doc.id);
                const isReady = doc.status === 'ready';
                return (
                  <div
                    key={doc.id}
                    className="ld-row"
                    data-selected={isSelected}
                  >
                    <button
                      type="button"
                      className="ld-select-box"
                      aria-label={isSelected ? `Bỏ chọn ${doc.title}` : `Chọn ${doc.title}`}
                      aria-pressed={isSelected}
                      onClick={() => toggleSelectDoc(doc.id)}
                    >
                      <span className="ld-select-check" aria-hidden="true">
                        {isSelected ? (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : null}
                      </span>
                    </button>
                    <Link href={`/documents?id=${doc.id}`} className="ld-row-link">
                      <div className="ld-row-info">
                        <div className="ld-row-name">{doc.title}</div>
                        <div className="ld-row-sub">
                          {new Date(doc.createdAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                          {doc.fileType ? ` · ${doc.fileType.toUpperCase()}` : ''}
                        </div>
                      </div>
                      <span className={`ld-badge ${isReady ? 'ok' : 'draft'}`}>
                        {isReady ? (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="9" />
                            <polyline points="12 7 12 12 15 14" />
                          </svg>
                        )}
                        {isReady ? 'Sẵn sàng' : 'Đang xử lý'}
                      </span>
                    </Link>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Quizzes Section */}
        <section className="ld-section" aria-label="Đề thi và ngân hàng">
          <div className="ld-section-head">
            <div className="ld-section-title">Đề thi &amp; Ngân hàng</div>
            <Link href="/quizzes" className="ld-section-link">Xem tất cả →</Link>
          </div>
          <div className="ld-list">
            {quizzes.length === 0 ? (
              <div className="ld-empty">
                <span className="ld-empty-ic" aria-hidden="true">
                  <AppIcon name="quizzes" width="20" height="20" />
                </span>
                <span>Chưa có đề thi nào. Bắt đầu biên soạn trực quan hoặc sinh đề từ tài liệu nguồn.</span>
                <Link href="/quizzes/create" className="ld-empty-cta">Mở trình tạo đề AI →</Link>
              </div>
            ) : (
              quizzes.slice(0, 5).map((quiz) => (
                <Link key={quiz.id} href={`/quizzes?id=${quiz.id}`} className="ld-row ld-row-plain">
                  <div className="ld-row-info">
                    <div className="ld-row-name">{quiz.title}</div>
                    <div className="ld-row-sub">
                      Thời lượng: {quiz.durationMinutes ?? 0} phút
                      {quiz.shareCode ? ` · Mã: ${quiz.shareCode}` : ''}
                    </div>
                  </div>
                  <span className={`ld-badge ${quiz.isPublished ? 'ok' : 'draft'}`}>
                    {quiz.isPublished ? (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                      </svg>
                    )}
                    {quiz.isPublished ? 'Đang mở' : 'Bản nháp'}
                  </span>
                </Link>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Lucian #178 Bulk Selection Dock — rises on spring.toast, leaves on transition.dismiss */}
      <ReducedMotionConfig>
        <AnimatePresence>
          {selectedDocs.size > 0 && (
            <motion.div
              key="dock"
              className="u178-dock"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, transform: reduce ? 'none' : `translate3d(0, 18px, 0) scale(${motionScale.toast})` }}
              animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', transition: { ...dockIn, opacity: dockFade } }}
              exit={{ opacity: 0, transform: reduce ? 'none' : `translate3d(0, 18px, 0) scale(${motionScale.toast})`, transition: dockOut }}
            >
              <div className="u178-count">
                <span aria-hidden="true" />
                {selectedDocs.size} tài liệu đã chọn
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Link href={`/quizzes/create?docIds=${Array.from(selectedDocs).join(',')}`} className="u178-btn">
                  Tạo đề từ mục chọn ↗
                </Link>
                <button type="button" className="u178-clear" onClick={clearSelection}>
                  Bỏ chọn
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </ReducedMotionConfig>
    </div>
  );
}
