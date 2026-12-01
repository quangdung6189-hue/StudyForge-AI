'use client';

import Link from 'next/link';
import { useEffect } from 'react';

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error', error.digest ?? error.name);
  }, [error]);

  return (
    <main
      className="ux"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: '24px',
        background: 'var(--ux-page)',
        color: 'var(--ux-ink)',
      }}
    >
      <section
        role="alert"
        style={{
          width: 'min(480px, 100%)',
          padding: '28px 24px',
          borderRadius: 20,
          background: 'var(--ux-surface)',
          border: '1px solid var(--ux-line)',
          boxShadow: 'var(--ux-elev-3)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            display: 'grid',
            placeItems: 'center',
            background: 'color-mix(in srgb, var(--ux-danger) 12%, transparent)',
            color: 'var(--ux-danger)',
          }}
          aria-hidden="true"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          </svg>
        </div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 850, letterSpacing: '-0.025em' }}>
          Đã xảy ra sự cố không mong muốn
        </h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--ux-ink-2)' }}>
          Trang hiện không thể hoàn tất yêu cầu. Bạn có thể thử tải lại trang hoặc quay về trang chủ.
        </p>
        {error.digest && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--ux-ink-3)' }}>
            Mã tham chiếu: <code>{error.digest}</code>
          </p>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              minHeight: 44,
              padding: '0 18px',
              borderRadius: 12,
              border: 0,
              background: 'var(--ux-accent)',
              color: 'var(--ux-accent-ink)',
              fontSize: 14,
              fontWeight: 750,
              cursor: 'pointer',
              touchAction: 'manipulation',
            }}
          >
            Thử lại
          </button>
          <Link
            href="/"
            style={{
              minHeight: 44,
              padding: '0 18px',
              borderRadius: 12,
              border: '1px solid var(--ux-line-2)',
              background: 'var(--ux-surface-2)',
              color: 'var(--ux-ink)',
              fontSize: 14,
              fontWeight: 700,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              touchAction: 'manipulation',
            }}
          >
            Về trang chủ
          </Link>
        </div>
      </section>
    </main>
  );
}
