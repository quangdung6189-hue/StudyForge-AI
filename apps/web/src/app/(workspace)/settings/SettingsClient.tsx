'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFeedback } from '@/components/ui/Feedback';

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

export function SettingsClient({ initialProfile }: { initialProfile: AccountProfileDTO }) {
  const router = useRouter();
  const { toast } = useFeedback();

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
      toast('Đã cập nhật mật khẩu.', 'success');
    } catch {
      setPwError('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <div className="sf-page">
      <div className="sf-page-head">
        <div>
          <span className="sf-page-eyebrow">TÀI KHOẢN &amp; BẢO MẬT</span>
          <h1>Cài đặt tài khoản</h1>
          <p>
            Quản lý thông tin hiển thị, trạng thái xác minh email, mật khẩu đăng nhập và liên kết Google OAuth.
          </p>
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

      {/* Card 3: Google OAuth Linking */}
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
