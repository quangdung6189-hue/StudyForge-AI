'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useFeedback } from '@/components/ui/Feedback';
import {
  getAccentPreference,
  getFontScalePreference,
  getReduceMotionPreference,
  getThemePreference,
  readStudyPrefs,
  saveStudyPrefs,
  setAccentPreference,
  setFontScalePreference,
  setReduceMotionPreference,
  setThemePreference,
  subscribePreferences,
  type AccentPreference,
  type FontScalePreference,
  type StudyPrefs,
  type ThemePreference,
} from '@/lib/personalization';

export interface AccountProfileDTO {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerifiedAt: string | null;
  hasPassword: boolean;
  googleLinked: boolean;
  googleConfigured: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ActiveSessionDTO {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

const ACCENT_OPTIONS: { id: AccentPreference; label: string; color: string }[] = [
  { id: 'indigo', label: 'Chàm (Mặc định)', color: '#4338CA' },
  { id: 'emerald', label: 'Ngọc lục bảo', color: '#059669' },
  { id: 'sky', label: 'Xanh dương', color: '#0284C7' },
  { id: 'amber', label: 'Hổ phách', color: '#D97706' },
];

const THEME_OPTIONS: { id: ThemePreference; label: string }[] = [
  { id: 'system', label: 'Theo máy' },
  { id: 'light', label: 'Sáng' },
  { id: 'dark', label: 'Tối' },
];

const FONT_OPTIONS: { id: FontScalePreference; label: string }[] = [
  { id: 'normal', label: 'Tiêu chuẩn' },
  { id: 'large', label: 'Lớn (+7%)' },
  { id: 'xlarge', label: 'Rất lớn (+15%)' },
];

function formatDateVi(iso: string | null) {
  if (!iso) return 'Chưa ghi nhận';
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return 'Chưa ghi nhận';
  }
}

function roleLabel(role: string) {
  if (role === 'teacher') return 'Giáo viên';
  if (role === 'admin') return 'Quản trị';
  return 'Học sinh';
}

export function SettingsClient({
  initialProfile,
  initialSessions = [],
}: {
  initialProfile: AccountProfileDTO;
  initialSessions?: ActiveSessionDTO[];
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();

  const [profile, setProfile] = useState<AccountProfileDTO>(initialProfile);
  const [name, setName] = useState(initialProfile.name);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState('');

  const [resendBusy, setResendBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');
  const [verifyError, setVerifyError] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  const [sessions, setSessions] = useState<ActiveSessionDTO[]>(initialSessions);
  const [sessionBusy, setSessionBusy] = useState<string | null>(null);

  const themePref = useSyncExternalStore(
    subscribePreferences,
    getThemePreference,
    () => 'system' as ThemePreference,
  );
  const accentPref = useSyncExternalStore(
    subscribePreferences,
    getAccentPreference,
    () => 'indigo' as AccentPreference,
  );
  const fontScalePref = useSyncExternalStore(
    subscribePreferences,
    getFontScalePreference,
    () => 'normal' as FontScalePreference,
  );
  const reduceMotionPref = useSyncExternalStore(
    subscribePreferences,
    getReduceMotionPreference,
    () => false,
  );
  const [studyPrefs, setStudyPrefs] = useState<StudyPrefs>(() => ({
    autoRemindTimer: true,
    autoShowExplanation: true,
  }));

  useEffect(() => {
    setStudyPrefs(readStudyPrefs());
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/profile')
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json().catch(() => null);
      })
      .then((data) => {
        if (!active || !data?.user) return;
        const next = data.user as Partial<AccountProfileDTO>;
        setProfile((prev) => ({
          ...prev,
          ...(typeof next.name === 'string' ? { name: next.name } : {}),
          ...(typeof next.emailVerifiedAt !== 'undefined'
            ? { emailVerifiedAt: next.emailVerifiedAt }
            : {}),
          ...(typeof next.hasPassword === 'boolean' ? { hasPassword: next.hasPassword } : {}),
          ...(typeof next.googleLinked === 'boolean' ? { googleLinked: next.googleLinked } : {}),
        }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) {
      setNameError('Tên hiển thị cần từ 1 đến 100 ký tự.');
      return;
    }
    setNameError('');
    setSavingName(true);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNameError(
          typeof data.error?.message === 'string'
            ? data.error.message
            : `Không thể cập nhật tên (HTTP ${res.status}).`,
        );
        return;
      }
      setProfile((prev) => ({ ...prev, name: trimmed }));
      setName(trimmed);
      toast('Đã cập nhật tên hiển thị.', 'success');
      router.refresh();
    } catch {
      setNameError('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setSavingName(false);
    }
  };

  const handleResendVerification = async () => {
    if (resendBusy) return;
    setResendBusy(true);
    setVerifyError('');
    setVerifyMsg('');
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof data.error?.message === 'string'
            ? data.error.message
            : `Không thể gửi email xác minh (HTTP ${res.status}).`;
        setVerifyError(msg);
        toast(msg, 'danger');
        return;
      }
      setVerifyMsg('Đã gửi liên kết xác minh mới. Vui lòng kiểm tra hộp thư của bạn.');
      toast('Đã gửi email xác minh.', 'success');
    } catch {
      setVerifyError('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setResendBusy(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');

    if (profile.hasPassword && !currentPassword) {
      setPwError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 12) {
      setPwError('Mật khẩu mới cần tối thiểu 12 ký tự.');
      return;
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      setPwError('Mật khẩu mới vượt quá giới hạn 72 bytes UTF-8.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setSavingPw(true);
    try {
      const payload = profile.hasPassword
        ? { currentPassword, newPassword }
        : { newPassword };
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwError(
          typeof data.error?.message === 'string'
            ? data.error.message
            : `Không thể cập nhật mật khẩu (HTTP ${res.status}).`,
        );
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setProfile((prev) => ({ ...prev, hasPassword: true }));
      void refreshSessions();
      toast('Đã cập nhật mật khẩu.', 'success');
    } catch {
      setPwError('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setSavingPw(false);
    }
  };

  const refreshSessions = async () => {
    try {
      const res = await fetch('/api/auth/sessions');
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.sessions)) {
        setSessions(data.sessions);
      }
    } catch {
      // Ignore refresh failure
    }
  };

  const handleRevokeSession = async (session: ActiveSessionDTO) => {
    if (sessionBusy) return;
    if (session.isCurrent) {
      const ok = await confirm({
        title: 'Đăng xuất phiên hiện tại?',
        message: 'Bạn sẽ cần đăng nhập lại trên trình duyệt này.',
        confirmLabel: 'Đăng xuất',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setSessionBusy(session.id);
    try {
      const res = await fetch(`/api/auth/sessions?id=${encodeURIComponent(session.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error?.message || 'Chưa thu hồi được phiên đăng nhập.', 'danger');
        return;
      }
      if (data.signedOutCurrent) {
        router.push('/sign-in');
        router.refresh();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      toast('Đã thu hồi phiên đăng nhập.', 'success');
    } catch {
      toast('Không thể kết nối máy chủ.', 'danger');
    } finally {
      setSessionBusy(null);
    }
  };

  const handleRevokeOthers = async () => {
    if (sessionBusy) return;
    const otherCount = sessions.filter((s) => !s.isCurrent).length;
    if (otherCount === 0) return;
    const ok = await confirm({
      title: `Đăng xuất khỏi ${otherCount} thiết bị khác?`,
      message: 'Chỉ giữ lại phiên làm việc trên trình duyệt này; mọi thiết bị hoặc tab cũ sẽ bị đăng xuất.',
      confirmLabel: 'Đăng xuất thiết bị khác',
      tone: 'danger',
    });
    if (!ok) return;
    setSessionBusy('others');
    try {
      const res = await fetch('/api/auth/sessions?scope=others', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error?.message || 'Chưa đăng xuất được các thiết bị khác.', 'danger');
        return;
      }
      setSessions((prev) => prev.filter((s) => s.isCurrent));
      toast(`Đã đăng xuất khỏi ${data.revoked ?? otherCount} phiên khác.`, 'success');
    } catch {
      toast('Không thể kết nối máy chủ.', 'danger');
    } finally {
      setSessionBusy(null);
    }
  };

  const handleRevokeAll = async () => {
    if (sessionBusy) return;
    const ok = await confirm({
      title: 'Đăng xuất khỏi tất cả thiết bị?',
      message: 'Toàn bộ phiên đăng nhập bao gồm cả trình duyệt này sẽ bị thu hồi ngay lập tức.',
      confirmLabel: 'Đăng xuất tất cả',
      tone: 'danger',
    });
    if (!ok) return;
    setSessionBusy('all');
    try {
      const res = await fetch('/api/auth/sessions?scope=all', { method: 'DELETE' });
      if (!res.ok) {
        toast('Chưa đăng xuất được toàn bộ phiên.', 'danger');
        return;
      }
      router.push('/sign-in');
      router.refresh();
    } catch {
      toast('Không thể kết nối máy chủ.', 'danger');
    } finally {
      setSessionBusy(null);
    }
  };

  const securityChecksCount =
    (profile.emailVerifiedAt ? 1 : 0) +
    (profile.hasPassword ? 1 : 0) +
    (profile.googleLinked ? 1 : 0);
  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;

  return (
    <div className="sf-page">
      <div className="sf-page-head">
        <div>
          <span className="sf-page-eyebrow">TÀI KHOẢN, CÁ NHÂN HÓA &amp; BẢO MẬT</span>
          <h1>Cài đặt tài khoản</h1>
          <p>
            Cá nhân hóa giao diện, cỡ chữ đọc bài, quản lý phiên đăng nhập thiết bị, mật khẩu và liên kết Google OAuth.
          </p>
        </div>
      </div>

      {/* Security Health Summary */}
      <div className="sf-sec-health" role="region" aria-label="Tổng quan bảo mật tài khoản">
        <div>
          <strong style={{ fontSize: 15, color: 'var(--ux-ink)' }}>
            Mức độ bảo vệ tài khoản ({securityChecksCount}/3 tiêu chí)
          </strong>
          <div style={{ fontSize: 13, color: 'var(--ux-ink-3)', marginTop: 2 }}>
            Tạo tài khoản: {formatDateVi(profile.createdAt)} · Phiên hoạt động: {sessions.length}
          </div>
        </div>
        <div className="sf-sec-checks">
          <span className="sf-badge" data-tone={profile.emailVerifiedAt ? 'good' : 'warn'}>
            {profile.emailVerifiedAt ? '✓ Đã xác minh email' : '! Chưa xác minh email'}
          </span>
          <span className="sf-badge" data-tone={profile.hasPassword ? 'good' : 'warn'}>
            {profile.hasPassword ? '✓ Có mật khẩu riêng' : '! Chưa đặt mật khẩu'}
          </span>
          <span className="sf-badge" data-tone={profile.googleLinked ? 'good' : 'accent'}>
            {profile.googleLinked ? '✓ Đã gắn Google OAuth' : 'Google chưa liên kết'}
          </span>
        </div>
      </div>

      <div className="sf-settings-grid">
        {/* Card 1: Profile & Email Verification */}
        <section className="sf-panel sf-settings-card" aria-labelledby="settings-profile-title">
          <div className="sf-panel-head" style={{ marginBottom: 0 }}>
            <h2 id="settings-profile-title">Hồ sơ &amp; Xác minh Email</h2>
            <div className="sf-settings-meta">
              <span className="sf-badge" data-tone="accent">
                {roleLabel(profile.role)}
              </span>
              <span
                className="sf-badge"
                data-tone={profile.emailVerifiedAt ? 'good' : 'warn'}
              >
                {profile.emailVerifiedAt ? 'Email đã xác minh' : 'Chưa xác minh email'}
              </span>
            </div>
          </div>

          <div className="sf-settings-kv">
            <div>
              <small>Email tài khoản</small>
              <strong>{profile.email}</strong>
            </div>
            <div>
              <small>Đăng nhập gần nhất</small>
              <strong>{formatDateVi(profile.lastLoginAt)}</strong>
            </div>
          </div>

          <form className="sf-settings-form" onSubmit={handleSaveName}>
            <label className="sf-field">
              <span>Tên hiển thị</span>
              <input
                className="sf-input"
                type="text"
                minLength={1}
                maxLength={100}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nhập họ và tên của bạn"
              />
            </label>

            {nameError && (
              <div className="sf-settings-inline-msg" data-tone="error" role="alert">
                {nameError}
              </div>
            )}

            <div className="sf-settings-actions">
              <button type="submit" className="sf-pbtn primary" disabled={savingName}>
                {savingName ? 'Đang lưu…' : 'Lưu tên hiển thị'}
              </button>
              {!profile.emailVerifiedAt && (
                <button
                  type="button"
                  className="sf-pbtn"
                  disabled={resendBusy}
                  onClick={handleResendVerification}
                >
                  {resendBusy ? 'Đang gửi…' : 'Gửi lại email xác minh'}
                </button>
              )}
            </div>

            {verifyMsg && (
              <div className="sf-settings-inline-msg" data-tone="ok" role="status">
                {verifyMsg}
              </div>
            )}
            {verifyError && (
              <div className="sf-settings-inline-msg" data-tone="error" role="alert">
                {verifyError}
              </div>
            )}
          </form>
        </section>

        {/* Card 2: Password & Security */}
        <section className="sf-panel sf-settings-card" aria-labelledby="settings-security-title">
          <div className="sf-panel-head" style={{ marginBottom: 0 }}>
            <h2 id="settings-security-title">Bảo mật &amp; Mật khẩu</h2>
            <span className="sf-badge" data-tone={profile.hasPassword ? 'good' : 'warn'}>
              {profile.hasPassword ? 'Đã thiết lập mật khẩu' : 'Đăng nhập qua Google'}
            </span>
          </div>

          <form className="sf-settings-form" onSubmit={handleSavePassword}>
            {profile.hasPassword && (
              <label className="sf-field">
                <span>Mật khẩu hiện tại</span>
                <div className="sf-settings-pw-wrap">
                  <input
                    className="sf-input"
                    type={showCurrentPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Nhập mật khẩu hiện tại"
                  />
                  <button
                    type="button"
                    className="sf-settings-eye"
                    aria-label={showCurrentPw ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
                    aria-pressed={showCurrentPw}
                    onClick={() => setShowCurrentPw((v) => !v)}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  </button>
                </div>
              </label>
            )}

            <label className="sf-field">
              <span>{profile.hasPassword ? 'Mật khẩu mới' : 'Thiết lập mật khẩu mới'}</span>
              <div className="sf-settings-pw-wrap">
                <input
                  className="sf-input"
                  type={showNewPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={12}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Tối thiểu 12 ký tự an toàn"
                />
                <button
                  type="button"
                  className="sf-settings-eye"
                  aria-label={showNewPw ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                  aria-pressed={showNewPw}
                  onClick={() => setShowNewPw((v) => !v)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </button>
              </div>
            </label>

            <label className="sf-field">
              <span>Xác nhận mật khẩu mới</span>
              <input
                className="sf-input"
                type={showNewPw ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={12}
                required
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu mới"
              />
            </label>

            {pwError && (
              <div className="sf-settings-inline-msg" data-tone="error" role="alert">
                {pwError}
              </div>
            )}

            <div className="sf-settings-actions">
              <button type="submit" className="sf-pbtn primary" disabled={savingPw}>
                {savingPw
                  ? 'Đang cập nhật…'
                  : profile.hasPassword
                    ? 'Đổi mật khẩu'
                    : 'Tạo mật khẩu'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Card 3: Personalization */}
      <div className="sf-settings-grid">
        <section className="sf-panel sf-settings-card" aria-labelledby="settings-personalize-title">
          <div className="sf-panel-head" style={{ marginBottom: 0 }}>
            <h2 id="settings-personalize-title">Cá nhân hóa giao diện</h2>
            <span className="sf-badge" data-tone="accent">
              Áp dụng ngay
            </span>
          </div>

          <div className="sf-pref-group">
            <span className="sf-pref-label">Chế độ hiển thị</span>
            <div className="sf-seg-row" role="group" aria-label="Chọn chế độ sáng tối">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="sf-seg-btn"
                  aria-pressed={themePref === opt.id}
                  onClick={() => {
                    setThemePreference(opt.id);
                    toast(`Đã chuyển giao diện: ${opt.label}.`, 'success');
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sf-pref-group">
            <span className="sf-pref-label">Màu nhấn chủ đạo</span>
            <div className="sf-seg-row" role="group" aria-label="Chọn màu nhấn chủ đạo">
              {ACCENT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="sf-seg-btn"
                  aria-pressed={accentPref === opt.id}
                  onClick={() => {
                    setAccentPreference(opt.id);
                    toast(`Đã đổi màu nhấn sang ${opt.label}.`, 'success');
                  }}
                >
                  <span
                    className="sf-accent-dot"
                    style={{ backgroundColor: opt.color }}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="sf-pref-group">
            <span className="sf-pref-label">Cỡ chữ đọc đề thi &amp; tài liệu</span>
            <div className="sf-seg-row" role="group" aria-label="Chọn cỡ chữ đọc bài">
              {FONT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="sf-seg-btn"
                  aria-pressed={fontScalePref === opt.id}
                  onClick={() => {
                    setFontScalePreference(opt.id);
                    toast(`Đã đặt cỡ chữ: ${opt.label}.`, 'success');
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="sf-toggle-row">
            <span className="sf-toggle-copy">
              <b>Giảm hiệu ứng chuyển động</b>
              <small>Tắt hiệu ứng trượt/nảy khi chuyển trang hoặc mở thẻ.</small>
            </span>
            <input
              type="checkbox"
              checked={reduceMotionPref}
              onChange={(e) => {
                setReduceMotionPreference(e.target.checked);
                toast(
                  e.target.checked ? 'Đã bật giảm chuyển động.' : 'Đã bật hiệu ứng đầy đủ.',
                  'info',
                );
              }}
            />
          </label>

          <label className="sf-toggle-row">
            <span className="sf-toggle-copy">
              <b>Nhắc mốc 5 phút cuối khi làm bài</b>
              <small>Hiện thông báo nhẹ khi phòng thi còn dưới 5 phút.</small>
            </span>
            <input
              type="checkbox"
              checked={studyPrefs.autoRemindTimer}
              onChange={(e) => {
                const next = { ...studyPrefs, autoRemindTimer: e.target.checked };
                setStudyPrefs(next);
                saveStudyPrefs(next);
              }}
            />
          </label>

          <label className="sf-toggle-row">
            <span className="sf-toggle-copy">
              <b>Hiển thị giải thích ngay khi ôn thẻ</b>
              <small>Mở sẵn phần giải thích và dẫn chứng sau khi lật thẻ.</small>
            </span>
            <input
              type="checkbox"
              checked={studyPrefs.autoShowExplanation}
              onChange={(e) => {
                const next = { ...studyPrefs, autoShowExplanation: e.target.checked };
                setStudyPrefs(next);
                saveStudyPrefs(next);
              }}
            />
          </label>
        </section>

        {/* Card 4: Active Sessions & Device Security */}
        <section className="sf-panel sf-settings-card" aria-labelledby="settings-sessions-title">
          <div className="sf-panel-head" style={{ marginBottom: 0 }}>
            <h2 id="settings-sessions-title">Phiên đăng nhập &amp; Thiết bị</h2>
            <span className="sf-badge" data-tone={sessions.length > 3 ? 'warn' : 'good'}>
              {sessions.length} phiên hoạt động
            </span>
          </div>

          <p className="sf-muted" style={{ margin: 0 }}>
            Kiểm tra các phiên đăng nhập đang mở bằng cookie bảo mật HttpOnly. Thu hồi ngay nếu nghi ngờ truy cập lạ.
          </p>

          <div className="sf-session-list">
            {sessions.length === 0 ? (
              <div className="sf-muted">Không có phiên hoạt động nào khác được ghi nhận.</div>
            ) : (
              sessions.map((s) => (
                <div key={s.id} className="sf-session-row">
                  <div className="sf-session-meta">
                    <div className="sf-session-title">
                      <span>{s.isCurrent ? 'Trình duyệt hiện tại' : 'Phiên đăng nhập khác'}</span>
                      {s.isCurrent && (
                        <span className="sf-badge" data-tone="good">
                          Đang dùng
                        </span>
                      )}
                    </div>
                    <div className="sf-session-sub">
                      Bắt đầu: {formatDateVi(s.createdAt)} · Hết hạn: {formatDateVi(s.expiresAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sf-pbtn sm danger"
                    disabled={sessionBusy !== null}
                    onClick={() => void handleRevokeSession(s)}
                  >
                    {sessionBusy === s.id
                      ? 'Đang thu hồi…'
                      : s.isCurrent
                        ? 'Đăng xuất phiên này'
                        : 'Thu hồi'}
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="sf-settings-actions" style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="sf-pbtn"
              disabled={sessionBusy !== null || otherSessionsCount === 0}
              onClick={() => void handleRevokeOthers()}
            >
              {sessionBusy === 'others'
                ? 'Đang đăng xuất…'
                : `Đăng xuất thiết bị khác (${otherSessionsCount})`}
            </button>
            <button
              type="button"
              className="sf-pbtn danger"
              disabled={sessionBusy !== null || sessions.length === 0}
              onClick={() => void handleRevokeAll()}
            >
              {sessionBusy === 'all' ? 'Đang đăng xuất…' : 'Đăng xuất tất cả thiết bị'}
            </button>
          </div>
        </section>
      </div>

      {/* Card 5: Google OAuth Linking */}
      <section className="sf-panel sf-settings-card" aria-labelledby="settings-google-title">
        <div className="sf-panel-head" style={{ marginBottom: 0 }}>
          <h2 id="settings-google-title">Liên kết Google OAuth</h2>
          <span className="sf-badge" data-tone={profile.googleLinked ? 'good' : 'accent'}>
            {profile.googleLinked ? 'Đã liên kết Google' : 'Chưa liên kết'}
          </span>
        </div>
        <p className="sf-muted">
          {profile.googleLinked
            ? 'Tài khoản Google trùng khớp email đã được liên kết để đăng nhập một chạm an toàn.'
            : profile.googleConfigured
              ? 'Liên kết tài khoản Google có cùng địa chỉ email để đăng nhập nhanh hơn mà không mất dữ liệu hiện tại.'
              : 'Máy chủ hiện chưa cấu hình Google OAuth. Bạn vẫn sử dụng đầy đủ email và mật khẩu.'}
        </p>
        {!profile.googleLinked && profile.googleConfigured && (
          <div className="sf-settings-actions">
            <a href="/api/auth/google?intent=link" className="sf-pbtn">
              Liên kết Google với tài khoản hiện tại
            </a>
          </div>
        )}
      </section>
    </div>
  );
}
