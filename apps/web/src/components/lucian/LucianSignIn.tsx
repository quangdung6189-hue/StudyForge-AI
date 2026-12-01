'use client';

// Lucian UX/UI Prompt #062 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#062
// Lucian UX/UI Prompt #401 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#401
// Lucian UX/UI Prompt #404 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#404
// Ported to React / Next.js with real StudyForge AI authentication, official Google button & live password strength meter

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import './sign-in.css';

export type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify';

const STRENGTH_LABELS = ['', 'Yếu', 'Trung bình', 'Mạnh', 'Rất mạnh'];
const TOKEN_RE = /^[a-f0-9]{64}$/i;
const emptySubscribe = () => () => {};
const verifyEmailRequestCache = new Map<string, Promise<{ ok: boolean; message: string }>>();

function verifyEmailOnce(trimmed: string): Promise<{ ok: boolean; message: string }> {
  const cached = verifyEmailRequestCache.get(trimmed);
  if (cached) return cached;

  const promise = fetch('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: trimmed }),
  })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          message:
            typeof data.error?.message === 'string'
              ? data.error.message
              : `Không thể xác minh email (HTTP ${res.status}).`,
        };
      }
      return {
        ok: true,
        message: 'Email của bạn đã được xác minh thành công.',
      };
    })
    .catch(() => {
      verifyEmailRequestCache.delete(trimmed);
      return {
        ok: false,
        message: 'Không thể kết nối máy chủ để xác minh email. Vui lòng thử lại.',
      };
    });

  verifyEmailRequestCache.set(trimmed, promise);
  return promise;
}

function GoogleMark() {
  return (
    <svg className="u401-g" viewBox="0 0 48 48" width="19" height="19" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function getPasswordStrength(value: string) {
  const hasLen = value.length >= 12;
  const hasNum = /\d/.test(value);
  const hasUpperOrSym = /[A-Z]|[^A-Za-z0-9\s]/.test(value);
  const hasBothCaseAndSym = /[a-z]/.test(value) && /[A-Z]/.test(value) && /[^A-Za-z0-9\s]/.test(value);

  let level = 0;
  if (value.length > 0) {
    level = Math.min(
      4,
      Math.max(1, (value.length >= 8 ? 1 : 0) + (hasLen ? 1 : 0) + (hasNum ? 1 : 0) + (hasUpperOrSym ? 1 : 0) + (hasBothCaseAndSym ? 1 : 0) - 1),
    );
    if (hasLen && hasNum && hasUpperOrSym) {
      level = value.length >= 16 || hasBothCaseAndSym ? 4 : 3;
    }
  }
  return { level, hasLen, hasNum, hasUpperOrSym };
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <g className="lid">
        <path d="M2 10s3-5.2 8-5.2S18 10 18 10s-3 5.2-8 5.2S2 10 2 10z" />
        <circle cx="10" cy="10" r="2.3" />
      </g>
      <g className="lash">
        <path d="M3 10.4c2 2.4 4.4 3.4 7 3.4s5-1 7-3.4M6 13l-1 1.6M10 14v1.8M14 13l1 1.6" />
      </g>
    </svg>
  );
}

function PasswordMeter({ password }: { password: string }) {
  const strength = getPasswordStrength(password);
  return (
    <div className="u404-meter-wrap" data-lv={strength.level}>
      <div className="u404-st">
        <div
          className="u404-bars"
          role="meter"
          aria-label="Độ mạnh mật khẩu"
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={strength.level}
          aria-valuetext={STRENGTH_LABELS[strength.level] || 'Chưa nhập'}
        >
          <i className={strength.level >= 1 ? 'is-on' : ''} />
          <i className={strength.level >= 2 ? 'is-on' : ''} />
          <i className={strength.level >= 3 ? 'is-on' : ''} />
          <i className={strength.level >= 4 ? 'is-on' : ''} />
        </div>
        <em>{STRENGTH_LABELS[strength.level]}</em>
      </div>

      <ul id="auth-pw-rules" className="u404-rules">
        <li className={strength.hasLen ? 'is-ok' : ''}>
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="7.5" />
            <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
          </svg>
          <span>Tối thiểu 12 ký tự</span>
        </li>
        <li className={strength.hasNum ? 'is-ok' : ''}>
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="7.5" />
            <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
          </svg>
          <span>Có ít nhất 1 chữ số</span>
        </li>
        <li className={strength.hasUpperOrSym ? 'is-ok' : ''}>
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="7.5" />
            <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
          </svg>
          <span>Có chữ hoa hoặc ký tự đặc biệt</span>
        </li>
      </ul>
    </div>
  );
}

export function LucianSignIn({
  googleEnabled = false,
  googleError = '',
  linkGoogle = false,
  currentEmail = '',
  initialMode = 'login',
  initialToken = '',
}: {
  googleEnabled?: boolean;
  googleError?: string;
  linkGoogle?: boolean;
  currentEmail?: string;
  initialMode?: AuthMode;
  initialToken?: string;
}) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [token, setToken] = useState(initialToken);
  const [role, setRole] = useState<'student' | 'teacher'>('student');
  const [inviteCode, setInviteCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [verifyState, setVerifyState] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const [resendBusy, setResendBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (mode !== 'verify') return;
    const trimmed = initialToken.trim();
    if (!TOKEN_RE.test(trimmed)) {
      const timer = setTimeout(() => {
        setVerifyState('error');
        setErrorMsg('Liên kết xác minh email thiếu mã token hợp lệ.');
      }, 0);
      return () => clearTimeout(timer);
    }

    let active = true;
    const startTimer = setTimeout(() => {
      if (active) {
        setVerifyState('pending');
        setErrorMsg('');
        setStatusMsg('');
      }
    }, 0);

    verifyEmailOnce(trimmed).then((result) => {
      if (!active) return;
      clearTimeout(startTimer);
      if (result.ok) {
        setVerifyState('success');
        setErrorMsg('');
        setStatusMsg(result.message);
      } else {
        setVerifyState('error');
        setStatusMsg('');
        setErrorMsg(result.message);
      }
    });

    return () => {
      active = false;
      clearTimeout(startTimer);
    };
  }, [mode, initialToken]);

  const triggerShake = () => {
    if (!rootRef.current) return;
    rootRef.current.classList.remove('shake');
    void rootRef.current.offsetWidth;
    rootRef.current.classList.add('shake');
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg('');
    setStatusMsg('');
    setOk(false);
    setBusy(false);
  };

  const handleResendVerification = async () => {
    if (resendBusy) return;
    setResendBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          typeof data.error?.message === 'string'
            ? data.error.message
            : `Không thể gửi lại email xác minh (HTTP ${res.status}).`,
        );
        return;
      }
      setStatusMsg('Đã gửi lại liên kết xác minh vào hộp thư của bạn.');
    } catch {
      setErrorMsg('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setResendBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg('');
    setStatusMsg('');

    if (mode === 'register' || mode === 'reset') {
      if (new TextEncoder().encode(password).length > 72) {
        setErrorMsg('Mật khẩu không được vượt quá 72 bytes UTF-8.');
        triggerShake();
        return;
      }
    }

    if (mode === 'reset') {
      if (!TOKEN_RE.test(token.trim())) {
        setErrorMsg('Mã khôi phục phải gồm đúng 64 ký tự thập lục phân.');
        triggerShake();
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Mật khẩu xác nhận không khớp.');
        triggerShake();
        return;
      }
    }

    setBusy(true);

    try {
      if (mode === 'forgot') {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) {
          setErrorMsg(
            typeof data.error?.message === 'string'
              ? data.error.message
              : `Không thể gửi yêu cầu khôi phục (HTTP ${res.status}).`,
          );
          triggerShake();
          return;
        }
        setStatusMsg(
          'Nếu email tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu đã được gửi tới hộp thư của bạn.',
        );
        return;
      }

      if (mode === 'reset') {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: token.trim(), password }),
        });
        const data = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) {
          setErrorMsg(
            typeof data.error?.message === 'string'
              ? data.error.message
              : `Không thể đặt lại mật khẩu (HTTP ${res.status}).`,
          );
          triggerShake();
          return;
        }
        setOk(true);
        setPassword('');
        setConfirmPassword('');
        setStatusMsg('Mật khẩu đã được cập nhật. Bạn có thể đăng nhập với mật khẩu mới.');
        return;
      }

      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const trimmedInviteCode = inviteCode.trim();
      const payload =
        mode === 'register'
          ? {
              email,
              password,
              name,
              role,
              ...(role === 'teacher' && trimmedInviteCode ? { inviteCode: trimmedInviteCode } : {}),
            }
          : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setBusy(false);
        const apiMessage = typeof data.error?.message === 'string' ? data.error.message : '';
        setErrorMsg(apiMessage || `Đăng nhập không thành công (HTTP ${res.status})`);
        triggerShake();
        return;
      }

      setOk(true);
      redirectTimerRef.current = setTimeout(() => {
        router.push('/dashboard');
        router.refresh();
      }, 650);
    } catch {
      setBusy(false);
      setErrorMsg('Không thể kết nối máy chủ. Vui lòng thử lại.');
    }
  };

  const headingTitle =
    mode === 'register'
      ? 'Tạo tài khoản StudyForge'
      : mode === 'forgot'
        ? 'Khôi phục mật khẩu'
        : mode === 'reset'
          ? 'Đặt lại mật khẩu mới'
          : mode === 'verify'
            ? 'Xác minh địa chỉ email'
            : 'Chào mừng trở lại';

  const headingSub =
    mode === 'register'
      ? 'Bắt đầu biến tài liệu thành đề thi & bộ ôn tập chuẩn'
      : mode === 'forgot'
        ? 'Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu'
        : mode === 'reset'
          ? 'Tạo mật khẩu mới an toàn cho tài khoản của bạn'
          : mode === 'verify'
            ? 'Xác nhận email để hoàn tất bảo mật tài khoản'
            : 'Đăng nhập vào không gian StudyForge AI';

  const hasValidPrefilledResetToken = mode === 'reset' && TOKEN_RE.test(initialToken.trim());

  return (
    <div ref={rootRef} className="ux u062">
      {mode === 'verify' ? (
        <div className="u062-pane" aria-busy={verifyState === 'pending'}>
          <div className="u062-head">
            <div className="u062-logo" aria-hidden="true">SF</div>
            <div>
              <h3>{headingTitle}</h3>
              <p className="u062-sub">{headingSub}</p>
            </div>
          </div>

          {verifyState === 'pending' && (
            <div className="u062-status-box" role="status">
              Đang xác minh email của bạn…
            </div>
          )}

          {statusMsg && (
            <div className="u062-status-box" role="status">
              {statusMsg}
            </div>
          )}

          {errorMsg && (
            <div className="u062-auth-error" role="alert">
              {errorMsg}
            </div>
          )}

          {verifyState === 'success' && (
            currentEmail ? (
              <Link href="/dashboard" className="u062-go ok">
                Vào bảng điều khiển
              </Link>
            ) : (
              <button
                type="button"
                className="u062-go"
                onClick={() => {
                  switchMode('login');
                  router.replace('/sign-in');
                }}
              >
                Đăng nhập ngay
              </button>
            )
          )}

          {verifyState === 'error' && (
            <>
              {currentEmail ? (
                <button
                  type="button"
                  className="u062-go"
                  disabled={resendBusy}
                  onClick={handleResendVerification}
                >
                  {resendBusy ? 'Đang gửi lại…' : 'Gửi lại email xác minh'}
                </button>
              ) : (
                <p className="u062-sub" style={{ marginBottom: 12 }}>
                  Hãy đăng nhập và gửi lại email xác minh từ trang Cài đặt tài khoản.
                </p>
              )}
              <div className="u062-toggle-mode">
                <button
                  type="button"
                  onClick={() => {
                    switchMode('login');
                    router.replace('/sign-in');
                  }}
                >
                  Đăng nhập ngay
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <form
          className="u062-pane"
          method="post"
          action={mode === 'register' ? '/api/auth/register' : '/api/auth/login'}
          onSubmit={handleSubmit}
          aria-busy={!hydrated || busy}
        >
          <fieldset className="u062-fields" disabled={!hydrated || busy || (ok && mode !== 'reset')}>
            <div className="u062-head">
              <div className="u062-logo" aria-hidden="true">SF</div>
              <div>
                <h3>{headingTitle}</h3>
                <p className="u062-sub">{headingSub}</p>
              </div>
            </div>

            {googleError && (
              <div className="u062-auth-error" role="alert">
                {googleError}
              </div>
            )}
            {currentEmail && (
              <p className="u062-current-account">
                Tài khoản hiện tại: <strong>{currentEmail}</strong>
              </p>
            )}
            {statusMsg && (
              <div className="u062-status-box" role="status">
                {statusMsg}
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <>
                {googleEnabled ? (
                  <>
                    <a
                      className="u062-google"
                      href="/api/auth/google"
                      onClick={() => setGoogleBusy(true)}
                      aria-busy={googleBusy}
                    >
                      <span className="u401-ic" aria-hidden="true">
                        {googleBusy ? (
                          <svg className="u401-arc" viewBox="0 0 20 20">
                            <circle cx="10" cy="10" r="8" stroke="#EA4335" strokeDashoffset="0" />
                            <circle cx="10" cy="10" r="8" stroke="#4285F4" strokeDashoffset="-12.57" />
                            <circle cx="10" cy="10" r="8" stroke="#34A853" strokeDashoffset="-25.13" />
                            <circle cx="10" cy="10" r="8" stroke="#FBBC05" strokeDashoffset="-37.7" />
                          </svg>
                        ) : (
                          <GoogleMark />
                        )}
                      </span>
                      <span>{googleBusy ? 'Đang kết nối Google…' : 'Tiếp tục với Google'}</span>
                    </a>
                    {linkGoogle && (
                      <a className="u062-google" href="/api/auth/google?intent=link">
                        <span className="u401-ic" aria-hidden="true">
                          <GoogleMark />
                        </span>
                        <span>Liên kết Google với tài khoản hiện tại</span>
                      </a>
                    )}
                  </>
                ) : (
                  <>
                    <button className="u062-google" type="button" disabled>
                      <span className="u401-ic" aria-hidden="true">
                        <GoogleMark />
                      </span>
                      <span>Tiếp tục với Google</span>
                    </button>
                    <span className="u062-google-note">
                      Đăng nhập Google hiện chưa cấu hình trên máy chủ này
                    </span>
                  </>
                )}

                <div className="u062-divider">hoặc dùng email</div>
              </>
            )}

            {mode === 'register' && (
              <>
                <div className="u062-f">
                  <label htmlFor="auth-name">Họ và tên</label>
                  <div className="u062-box">
                    <input
                      id="auth-name"
                      name="name"
                      autoComplete="name"
                      type="text"
                      required
                      placeholder="Nguyễn Văn A"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="u062-f">
                  <label htmlFor="auth-role">Vai trò</label>
                  <div className="u062-box">
                    <select
                      id="auth-role"
                      name="role"
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'student' | 'teacher')}
                    >
                      <option value="student">Học sinh / Sinh viên</option>
                      <option value="teacher">Giáo viên / Giảng viên</option>
                    </select>
                  </div>
                </div>

                {role === 'teacher' && (
                  <div className="u062-f">
                    <label htmlFor="auth-invite-code">Mã mời giáo viên (nếu có)</label>
                    <div className="u062-box">
                      <input
                        id="auth-invite-code"
                        name="inviteCode"
                        type="text"
                        maxLength={64}
                        autoComplete="off"
                        placeholder="Nhập mã mời nếu trường/máy chủ yêu cầu"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
              <div className="u062-f">
                <label htmlFor="auth-email">Email</label>
                <div className="u062-box">
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    required
                    placeholder="name@school.edu.vn"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                  />
                </div>
              </div>
            )}

            {mode === 'reset' && !hasValidPrefilledResetToken && (
              <div className="u062-f">
                <label htmlFor="auth-reset-token">Mã khôi phục</label>
                <div className="u062-box">
                  <input
                    id="auth-reset-token"
                    name="token"
                    type="text"
                    required
                    placeholder="Dán mã 64 ký tự từ email khôi phục"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    autoComplete="one-time-code"
                  />
                </div>
              </div>
            )}

            {(mode === 'login' || mode === 'register' || (mode === 'reset' && !ok)) && (
              <div className="u062-f">
                <div className="u062-f-head">
                  <label htmlFor="auth-password">
                    {mode === 'reset' ? 'Mật khẩu mới' : 'Mật khẩu'}
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      className="u062-link-btn"
                      onClick={() => switchMode('forgot')}
                    >
                      Quên mật khẩu?
                    </button>
                  )}
                </div>
                <div className="u062-box">
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' || mode === 'reset' ? 12 : undefined}
                    placeholder={
                      mode === 'register' || mode === 'reset'
                        ? 'Tối thiểu 12 ký tự an toàn'
                        : 'Nhập mật khẩu của bạn'
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => {
                      if (e.getModifierState) setCapsOn(e.getModifierState('CapsLock'));
                    }}
                    autoComplete={
                      mode === 'register' || mode === 'reset' ? 'new-password' : 'current-password'
                    }
                    aria-describedby={
                      mode === 'register' || mode === 'reset' ? 'auth-pw-rules' : undefined
                    }
                  />
                  <button
                    className="u062-eye"
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-pressed={showPassword}
                  >
                    <EyeIcon />
                  </button>
                </div>

                {(mode === 'register' || mode === 'reset') && (
                  <PasswordMeter password={password} />
                )}

                {capsOn && <span className="u062-caps">Đang bật phím Caps Lock</span>}
              </div>
            )}

            {mode === 'reset' && !ok && (
              <div className="u062-f">
                <label htmlFor="auth-confirm-password">Xác nhận mật khẩu mới</label>
                <div className="u062-box">
                  <input
                    id="auth-confirm-password"
                    name="confirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={12}
                    placeholder="Nhập lại mật khẩu mới"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <span className="u062-err" role="alert">
                {errorMsg}
              </span>
            )}

            {mode === 'reset' && ok ? (
              <button
                type="button"
                className="u062-go ok"
                onClick={() => {
                  switchMode('login');
                  router.replace('/sign-in');
                }}
              >
                Đăng nhập ngay
              </button>
            ) : (
              <button
                className={`u062-go ${busy ? 'busy' : ''} ${ok ? 'ok' : ''}`}
                type="submit"
                disabled={busy || ok}
              >
                {busy ? (
                  <i aria-hidden="true" />
                ) : ok ? (
                  <span aria-label="Thành công">✓</span>
                ) : (
                  <span>
                    {mode === 'register'
                      ? 'Đăng ký ngay'
                      : mode === 'forgot'
                        ? 'Gửi hướng dẫn khôi phục'
                        : mode === 'reset'
                          ? 'Cập nhật mật khẩu'
                          : 'Đăng nhập'}
                  </span>
                )}
              </button>
            )}

            {mode === 'forgot' && statusMsg && (
              <button
                type="button"
                className="u062-secondary-btn"
                onClick={() => switchMode('reset')}
              >
                Nhập mã khôi phục
              </button>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div className="u062-toggle-mode">
                <span>{mode === 'register' ? 'Đã có tài khoản?' : 'Chưa có tài khoản?'}</span>
                <button
                  type="button"
                  onClick={() => switchMode(mode === 'register' ? 'login' : 'register')}
                >
                  {mode === 'register' ? 'Đăng nhập ngay' : 'Tạo tài khoản mới'}
                </button>
              </div>
            )}

            {(mode === 'forgot' || mode === 'reset') && (
              <div className="u062-toggle-mode">
                <button
                  type="button"
                  onClick={() => {
                    switchMode('login');
                    router.replace('/sign-in');
                  }}
                >
                  Quay lại đăng nhập
                </button>
              </div>
            )}

            {linkGoogle && (
              <div className="u062-toggle-mode">
                <Link href="/dashboard">Trở lại bảng điều khiển</Link>
              </div>
            )}
          </fieldset>
        </form>
      )}
    </div>
  );
}
