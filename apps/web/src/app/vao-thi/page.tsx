import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LucianThemeSwitch } from '@/components/lucian/LucianThemeSwitch';
import { ExamRoomView } from '@/components/exam/ExamRoomView';
import '@/components/exam/exam-room.css';

export const metadata: Metadata = {
  title: 'Vào phòng thi trực tuyến — StudyForge AI',
  description: 'Nhập mã đề thi hoặc luyện tập trực tiếp từ giáo viên không cần đăng nhập.',
};

export default function PublicExamPortalPage() {
  return (
    <div className="ux vt-shell">
      <header className="vt-header">
        <div className="vt-header-inner">
          <Link href="/" className="vt-brand" aria-label="StudyForge AI — Trang chủ">
            <span className="vt-brand-mark" aria-hidden="true">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
                <path d="M8 7h8" />
                <path d="M8 11h6" />
              </svg>
            </span>
            <span className="vt-brand-text">
              StudyForge AI
              <small>Phòng thi &amp; Luyện tập trực tuyến</small>
            </span>
          </Link>

          <div className="vt-header-actions">
            <Link href="/" className="vt-nav-link">
              Trang chủ
            </Link>
            <Link href="/sign-in" className="vt-nav-btn">
              Đăng nhập
            </Link>
            <LucianThemeSwitch />
          </div>
        </div>
      </header>

      <main className="vt-main">
        <Suspense
          fallback={
            <div
              className="take-exam-canvas"
              style={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}
            >
              <div
                className="sf-skel"
                style={{ width: 'min(480px, 92vw)', height: 320, borderRadius: 24 }}
              />
            </div>
          }
        >
          <ExamRoomView mode="public" />
        </Suspense>
      </main>
    </div>
  );
}
