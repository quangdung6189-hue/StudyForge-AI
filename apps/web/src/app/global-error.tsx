'use client';

import Link from 'next/link';
import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Critical global error', error.digest ?? error.name);
  }, [error]);

  return (
    <html lang="vi">
      <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <style>{`
          :root { color-scheme: light dark; --ge-bg: #F8FAFC; --ge-card: #FFFFFF; --ge-ink: #0F172A; --ge-muted: #475569; --ge-line: rgba(15, 23, 42, 0.14); --ge-accent: #3730A3; --ge-accent-ink: #FFFFFF; }
          @media (prefers-color-scheme: dark) {
            :root { --ge-bg: #0B1120; --ge-card: #111827; --ge-ink: #F8FAFC; --ge-muted: #CBD5E1; --ge-line: rgba(148, 163, 184, 0.24); --ge-accent: #818CF8; --ge-accent-ink: #0B1120; }
          }
        `}</style>
        <main
          style={{
            minHeight: '100dvh',
            display: 'grid',
            placeItems: 'center',
            padding: '24px',
            background: 'var(--ge-bg)',
            color: 'var(--ge-ink)',
          }}
        >
          <section
            role="alert"
            style={{
              width: 'min(460px, 100%)',
              padding: '28px 24px',
              borderRadius: 20,
              background: 'var(--ge-card)',
              border: '1px solid var(--ge-line)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>
              Hệ thống tạm thời gián đoạn
            </h1>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--ge-muted)' }}>
              Ứng dụng vừa gặp lỗi nghiêm trọng khi hiển thị. Vui lòng thử tải lại.
            </p>
            {error.digest && (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--ge-muted)' }}>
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
                  background: 'var(--ge-accent)',
                  color: 'var(--ge-accent-ink)',
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: 'pointer',
                  touchAction: 'manipulation',
                }}
              >
                Tải lại ứng dụng
              </button>
              <Link
                href="/"
                style={{
                  minHeight: 44,
                  padding: '0 18px',
                  borderRadius: 12,
                  border: '1px solid var(--ge-line)',
                  background: 'transparent',
                  color: 'var(--ge-ink)',
                  fontSize: 14,
                  fontWeight: 600,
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
      </body>
    </html>
  );
}
