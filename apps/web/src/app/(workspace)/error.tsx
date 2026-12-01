'use client';

import Link from 'next/link';
import { useEffect } from 'react';

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Workspace route error', error.digest ?? error.name);
  }, [error]);

  return (
    <div className="sf-page" style={{ paddingTop: 24 }}>
      <section
        role="alert"
        className="sf-panel"
        style={{
          maxWidth: 540,
          margin: '24px auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <span className="sf-page-eyebrow">SỰ CỐ KHÔNG GIAN LÀM VIỆC</span>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 850, color: 'var(--ux-ink)' }}>
          Không thể tải mục này lúc này
        </h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--ux-ink-2)' }}>
          Dữ liệu của bạn vẫn an toàn. Hãy thử tải lại phần này hoặc quay về bảng điều khiển.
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
            className="sf-pbtn primary"
          >
            Thử tải lại
          </button>
          <Link href="/dashboard" className="sf-pbtn">
            Về bảng điều khiển
          </Link>
        </div>
      </section>
    </div>
  );
}
