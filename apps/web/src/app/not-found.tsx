import Link from 'next/link';

export default function NotFoundPage() {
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
        style={{
          width: 'min(480px, 100%)',
          padding: '32px 26px',
          borderRadius: 20,
          background: 'var(--ux-surface)',
          border: '1px solid var(--ux-line)',
          boxShadow: 'var(--ux-elev-3)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 800,
            letterSpacing: '0.12em',
            color: 'var(--ux-accent-text)',
          }}
        >
          404 · KHÔNG TÌM THẤY TRANG
        </span>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 850, letterSpacing: '-0.025em' }}>
          Đường dẫn không tồn tại
        </h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--ux-ink-2)' }}>
          Trang bạn đang tìm có thể đã được di chuyển hoặc đường dẫn chưa chính xác.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
          <Link
            href="/dashboard"
            style={{
              minHeight: 44,
              padding: '0 18px',
              borderRadius: 12,
              background: 'var(--ux-accent)',
              color: 'var(--ux-accent-ink)',
              fontSize: 14,
              fontWeight: 750,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              touchAction: 'manipulation',
            }}
          >
            Bảng điều khiển
          </Link>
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
            Trang chủ
          </Link>
        </div>
      </section>
    </main>
  );
}
