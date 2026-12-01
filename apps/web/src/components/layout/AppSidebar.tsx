// Lucian UX/UI Prompt #040 (Desktop Rail) & #041 (Mobile Notched Bottom Tab Bar)
// MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#040
'use client';

import React, { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AppIcon, type AppIconName } from './AppIcon';
import { Modal } from '../ui/Modal';
import './app-sidebar.css';

interface AppSidebarProps {
  user?: { name: string; email: string; role: string } | null;
}

const ICONS: Record<string, AppIconName> = {
  '/dashboard': 'dashboard',
  '/documents': 'documents',
  '/quizzes/create': 'create',
  '/quizzes': 'quizzes',
  '/bank': 'bank',
  '/classes': 'classes',
  '/quizzes/take': 'take',
  '/study': 'study',
  '/history': 'progress',
  '/settings': 'settings',
};

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Tổng quan' },
  { href: '/documents', label: 'Tài liệu' },
  { href: '/quizzes/create', label: 'Tạo đề AI' },
  { href: '/quizzes', label: 'Ngân hàng đề' },
  { href: '/bank', label: 'Kho câu hỏi' },
  { href: '/classes', label: 'Lớp học' },
  { href: '/quizzes/take', label: 'Vào thi' },
  { href: '/study', label: 'Ôn luyện' },
  { href: '/history', label: 'Tiến bộ' },
  { href: '/settings', label: 'Cài đặt' },
];

const MOBILE_PRIMARY_ITEMS = [
  { href: '/dashboard', label: 'Tổng quan' },
  { href: '/documents', label: 'Tài liệu' },
  { href: '/quizzes/create', label: 'Tạo đề' },
  { href: '/quizzes/take', label: 'Vào thi' },
  { href: '/study', label: 'Ôn luyện' },
];

const MOBILE_MORE_ITEMS = [
  { href: '/quizzes', label: 'Ngân hàng đề' },
  { href: '/bank', label: 'Kho câu hỏi' },
  { href: '/classes', label: 'Lớp học' },
  { href: '/history', label: 'Tiến bộ' },
  { href: '/settings', label: 'Cài đặt tài khoản' },
];

/** Longest matching route prefix, so nested pages (e.g. /quizzes/<id>/analytics) light their section. */
function matchIndex(items: { href: string }[], path: string) {
  let best = -1;
  let length = -1;
  items.forEach((item, i) => {
    if ((path === item.href || path.startsWith(`${item.href}/`)) && item.href.length > length) {
      best = i;
      length = item.href.length;
    }
  });
  return best;
}

const wideListeners = new Set<() => void>();

function subscribeWide(callback: () => void) {
  wideListeners.add(callback);
  window.addEventListener('storage', callback);
  return () => {
    wideListeners.delete(callback);
    window.removeEventListener('storage', callback);
  };
}

function getWideSnapshot() {
  try {
    return localStorage.getItem('sf-rail-wide') === '1';
  } catch {
    return false;
  }
}

function roleLabel(role: string) {
  if (role === 'teacher') return 'Giáo viên';
  if (role === 'admin') return 'Quản trị';
  return 'Học sinh';
}

export function AppSidebar({ user }: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isWide = useSyncExternalStore(subscribeWide, getWideSnapshot, () => false);
  const [moreOpen, setMoreOpen] = useState(false);
  const disablePrefetch = pathname.startsWith('/quizzes/take');

  const setWide = (next: boolean) => {
    try {
      localStorage.setItem('sf-rail-wide', next ? '1' : '0');
    } catch {}
    wideListeners.forEach((listener) => listener());
  };

  const handleLogout = async () => {
    setMoreOpen(false);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Redirect even if network fails while offline
    } finally {
      router.push('/sign-in');
      router.refresh();
    }
  };

  const activeDesktopIndex = matchIndex(NAV_ITEMS, pathname);
  const activeIndex = Math.max(0, activeDesktopIndex);
  const primaryMobileIndex = matchIndex(MOBILE_PRIMARY_ITEMS, pathname);
  const isMoreRoute =
    primaryMobileIndex < 0 && matchIndex(MOBILE_MORE_ITEMS, pathname) >= 0;
  const mobileIndex = isMoreRoute || moreOpen ? 5 : primaryMobileIndex;

  return (
    <aside
      className="ux u040"
      data-wide={isWide}
      style={
        {
          '--active-index': activeIndex,
          '--mobile-index': Math.max(0, mobileIndex),
          '--mobile-visible': mobileIndex >= 0 ? 1 : 0,
        } as React.CSSProperties
      }
    >
      {/* Desktop Rail View */}
      <nav className="u040-rail" aria-label="Menu chính">
        <div>
          <div className="u040-top">
            <Link
              href="/dashboard"
              prefetch={disablePrefetch ? false : undefined}
              className="u040-brand"
              title="StudyForge AI - Bảng điều khiển"
              onClick={() => {
                if (!isWide) setWide(true);
              }}
            >
              <span className="u040-logo" aria-hidden="true">
                <AppIcon name="forge" />
              </span>
              <span className="u040-name">StudyForge AI</span>
            </Link>

            {isWide && (
              <button
                className="u040-tog-header"
                type="button"
                aria-expanded={isWide}
                aria-label="Thu gọn thanh bên"
                title="Thu gọn thanh bên"
                onClick={(e) => {
                  e.stopPropagation();
                  setWide(false);
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            )}
          </div>

          <ul className="u040-nav">
            <li className="u040-hl" role="presentation" />
            {NAV_ITEMS.map((item, i) => {
              const isActive = i === activeDesktopIndex;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    prefetch={disablePrefetch ? false : undefined}
                    className="u040-it"
                    style={{ '--i': i } as React.CSSProperties}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={item.label}
                    data-tip={item.label}
                  >
                    <AppIcon name={ICONS[item.href]} active={isActive} />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="u040-bottom">
          <button
            className="u040-footer-tog"
            type="button"
            aria-expanded={isWide}
            aria-label={isWide ? 'Thu gọn thanh bên' : 'Mở rộng thanh bên'}
            title={isWide ? 'Thu gọn thanh bên' : 'Mở rộng thanh bên'}
            onClick={() => setWide(!isWide)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isWide ? (
                <>
                  <rect width="18" height="18" x="3" y="3" rx="2" />
                  <path d="M9 3v18" />
                  <polyline points="16 15 13 12 16 9" />
                </>
              ) : (
                <>
                  <rect width="18" height="18" x="3" y="3" rx="2" />
                  <path d="M9 3v18" />
                  <polyline points="14 9 17 12 14 15" />
                </>
              )}
            </svg>
            <span>Thu gọn thanh bên</span>
          </button>

          {user && (
            <div className="u040-me">
              <Link
                href="/settings"
                className="u040-me-link"
                aria-label={`Cài đặt tài khoản — ${user.name}`}
                title={!isWide ? `${user.name} (${roleLabel(user.role)})` : 'Cài đặt tài khoản'}
              >
                <span className="u040-av" aria-hidden="true">
                  {user.name.charAt(0).toUpperCase()}
                </span>
                <div className="u040-me-info">
                  <div className="u040-me-name">{user.name}</div>
                  <div className="u040-me-role">{roleLabel(user.role)}</div>
                </div>
              </Link>
              <button
                className="u040-logout"
                type="button"
                onClick={handleLogout}
                aria-label="Đăng xuất"
                title="Đăng xuất"
              >
                <AppIcon name="logout" width="18" height="18" />
              </button>
            </div>
          )}
        </div>
      </nav>

      {/* Mobile Notched Bottom Tab Bar View (Lucian #041) */}
      <nav className="u041-mobile-nav" aria-label="Điều hướng chính di động">
        <div className="u041-bar" aria-hidden="true" />
        <span className="u041-bub" aria-hidden="true" />
        <ul className="u041-tabs">
          {MOBILE_PRIMARY_ITEMS.map((item, i) => {
            const isSelected = !moreOpen && i === primaryMobileIndex;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  prefetch={disablePrefetch ? false : undefined}
                  className="u041-tab"
                  aria-current={isSelected ? 'page' : undefined}
                  aria-label={item.label}
                >
                  <span className="u041-ic" aria-hidden="true">
                    <AppIcon name={ICONS[item.href]} active={isSelected} />
                  </span>
                  <span className="u041-lab">{item.label}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              className="u041-tab"
              aria-expanded={moreOpen}
              aria-haspopup="dialog"
              aria-label="Thêm mục điều hướng và tài khoản"
              data-open={moreOpen || isMoreRoute ? 'true' : undefined}
              onClick={() => setMoreOpen((prev) => !prev)}
            >
              <span className="u041-ic" aria-hidden="true">
                <AppIcon name="more" active={moreOpen || isMoreRoute} />
              </span>
              <span className="u041-lab">Thêm</span>
            </button>
          </li>
        </ul>
      </nav>

      <Modal
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Menu & Tài khoản"
        showCloseButton
        className="u041-more-sheet"
      >
        {user && (
          <div className="u041-sheet-user">
            <div className="u041-sheet-user-meta">
              <span className="u040-av" aria-hidden="true">
                {user.name.charAt(0).toUpperCase()}
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="u041-sheet-user-name">{user.name}</div>
                <div className="u041-sheet-user-email">{user.email}</div>
              </div>
            </div>
            <span className="u041-sheet-role">{roleLabel(user.role)}</span>
          </div>
        )}

        <nav aria-label="Các mục mở rộng">
          <div className="u041-sheet-links">
            {MOBILE_MORE_ITEMS.map((item) => {
              const isCurrent = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={disablePrefetch ? false : undefined}
                  className="u041-sheet-link"
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <AppIcon name={ICONS[item.href]} active={isCurrent} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>

        <div className="u041-sheet-actions">
          <button type="button" className="u041-sheet-logout" onClick={handleLogout}>
            <AppIcon name="logout" width="18" height="18" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </Modal>
    </aside>
  );
}
