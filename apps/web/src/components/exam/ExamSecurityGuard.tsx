'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFeedback } from '@/components/ui/Feedback';

export interface ExamSecurityGuardProps {
  enabled: boolean;
  active: boolean;
  maxViolations: number;
  learnerLabel?: string;
  shareCode?: string;
  violations: number;
  onViolation: (nextCount: number, reason: string) => void;
  onAutoSubmit: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.matches('.q-input, input, textarea, select, [contenteditable="true"]')) {
    return true;
  }
  return Boolean(target.closest('.q-input, input, textarea, select, [contenteditable="true"]'));
}

function subscribeFullscreen(callback: () => void) {
  document.addEventListener('fullscreenchange', callback);
  return () => document.removeEventListener('fullscreenchange', callback);
}

function getFullscreenSnapshot() {
  return typeof document !== 'undefined' && Boolean(document.fullscreenElement);
}

export function ExamSecurityGuard({
  enabled,
  active,
  maxViolations,
  learnerLabel,
  shareCode,
  violations,
  onViolation,
  onAutoSubmit,
}: ExamSecurityGuardProps) {
  const isLocked = enabled && active;
  const { toast } = useFeedback();
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenSnapshot,
    () => false,
  );

  const [warning, setWarning] = useState<{ text: string; level: 'warn' | 'danger' } | null>(null);
  const [veilOpen, setVeilOpen] = useState(false);
  const [clockText, setClockText] = useState('');

  const violationsRef = useRef(violations);
  const maxViolationsRef = useRef(maxViolations);
  const onViolationRef = useRef(onViolation);
  const onAutoSubmitRef = useRef(onAutoSubmit);
  const toastRef = useRef(toast);
  const lastViolationAtRef = useRef(0);
  const lastToastAtRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const veilTimerRef = useRef<number | null>(null);

  useEffect(() => {
    violationsRef.current = violations;
  }, [violations]);

  useEffect(() => {
    maxViolationsRef.current = maxViolations;
  }, [maxViolations]);

  useEffect(() => {
    onViolationRef.current = onViolation;
  }, [onViolation]);

  useEffect(() => {
    onAutoSubmitRef.current = onAutoSubmit;
  }, [onAutoSubmit]);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    if (isLocked && isFullscreen) {
      document.body.setAttribute('data-exam-fullscreen', 'true');
    } else {
      document.body.removeAttribute('data-exam-fullscreen');
    }
    return () => {
      document.body.removeAttribute('data-exam-fullscreen');
    };
  }, [isLocked, isFullscreen]);

  // Live minute clock for watermark (client-only interval callback to avoid SSR mismatch)
  useEffect(() => {
    if (!isLocked) return;
    const updateClock = () => {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      setClockText(`${hh}:${mm}`);
    };
    const initTimer = window.setTimeout(updateClock, 0);
    const timer = window.setInterval(updateClock, 30_000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(timer);
    };
  }, [isLocked]);

  const notifyPolite = useCallback((message: string, level: 'warn' | 'danger' = 'warn') => {
    setWarning({ text: message, level });
    const now = Date.now();
    if (now - lastToastAtRef.current >= 2200) {
      lastToastAtRef.current = now;
      toastRef.current(message, level === 'danger' ? 'danger' : 'info');
    }
  }, []);

  const showPrivacyVeil = useCallback(() => {
    setVeilOpen(true);
    if (veilTimerRef.current) window.clearTimeout(veilTimerRef.current);
    veilTimerRef.current = window.setTimeout(() => {
      veilTimerRef.current = null;
      setVeilOpen(false);
    }, 2200);
  }, []);

  const recordViolation = useCallback(
    (reason: string) => {
      const now = Date.now();
      // Coalesce blur + visibilitychange firing together on a single tab switch
      if (now - lastViolationAtRef.current < 600) return;
      lastViolationAtRef.current = now;

      const nextCount = violationsRef.current + 1;
      violationsRef.current = nextCount;
      onViolationRef.current(nextCount, reason);

      const limit = maxViolationsRef.current;
      if (limit > 0 && nextCount >= limit) {
        notifyPolite(
          `${reason} (${nextCount}/${limit}). Hệ thống đang tự động nộp bài theo quy chế phòng thi.`,
          'danger',
        );
        if (!autoSubmittedRef.current) {
          autoSubmittedRef.current = true;
          onAutoSubmitRef.current();
        }
      } else if (limit > 0) {
        notifyPolite(
          `Cảnh báo bảo mật: ${reason} (${nextCount}/${limit}). Vượt ${limit} lần bài sẽ tự động nộp.`,
          'warn',
        );
      } else {
        notifyPolite(
          `Ghi nhận cảnh báo rời màn hình (${nextCount} lần): ${reason}. Vui lòng giữ nguyên cửa sổ làm bài.`,
          'warn',
        );
      }
    },
    [notifyPolite],
  );

  // Main security lock lifecycle: strictly active ONLY while enabled && active,
  // and releases 100% of locks, body attributes, listeners, and fullscreen on deactivate/unmount.
  useEffect(() => {
    if (!isLocked) return;

    document.body.setAttribute('data-exam-locked', 'true');

    const handleClipboard = (event: ClipboardEvent) => {
      event.preventDefault();
      notifyPolite('Chế độ bảo mật phòng thi không cho phép sao chép, cắt hoặc dán nội dung.');
    };

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      notifyPolite('Menu chuột phải đang tạm khóa trong khi làm bài.');
    };

    const handleDragStart = (event: DragEvent) => {
      event.preventDefault();
    };

    const handleSelectStart = (event: Event) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (event.key === 'F12') {
        event.preventDefault();
        event.stopPropagation();
        notifyPolite('Phím tắt công cụ kiểm tra đang bị khóa trong chế độ bảo mật.');
        return;
      }

      if (event.key === 'PrintScreen') {
        event.preventDefault();
        showPrivacyVeil();
        notifyPolite('Đã phát hiện thao tác chụp màn hình — nội dung được làm mờ tạm thời.', 'danger');
        return;
      }

      if (mod && event.shiftKey && (key === 'i' || key === 'j' || key === 'c')) {
        event.preventDefault();
        event.stopPropagation();
        notifyPolite('Phím tắt DevTools đang bị khóa trong chế độ bảo mật.');
        return;
      }

      if (mod && ['c', 'x', 'v', 'p', 's', 'u'].includes(key)) {
        event.preventDefault();
        event.stopPropagation();
        notifyPolite(
          key === 'p'
            ? 'Không thể in đề thi khi chế độ bảo mật đang bật.'
            : 'Phím tắt sao chép, dán hoặc lưu trang đang tạm khóa trong phòng thi.',
        );
        return;
      }

      if (mod && key === 'a' && !isEditableTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'PrintScreen') {
        showPrivacyVeil();
        notifyPolite('Đã phát hiện thao tác chụp màn hình — nội dung được làm mờ tạm thời.', 'danger');
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        recordViolation('Chuyển tab hoặc thu nhỏ trình duyệt');
      }
    };

    const handleWindowBlur = () => {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'AUDIO' || activeEl.tagName === 'IFRAME')) {
        return;
      }
      recordViolation('Rời khỏi cửa sổ làm bài');
    };

    document.addEventListener('copy', handleClipboard, true);
    document.addEventListener('cut', handleClipboard, true);
    document.addEventListener('paste', handleClipboard, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('dragstart', handleDragStart, true);
    document.addEventListener('selectstart', handleSelectStart, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      document.removeEventListener('copy', handleClipboard, true);
      document.removeEventListener('cut', handleClipboard, true);
      document.removeEventListener('paste', handleClipboard, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('dragstart', handleDragStart, true);
      document.removeEventListener('selectstart', handleSelectStart, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);

      document.body.removeAttribute('data-exam-locked');
      autoSubmittedRef.current = false;
      if (veilTimerRef.current) {
        window.clearTimeout(veilTimerRef.current);
        veilTimerRef.current = null;
      }
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [isLocked, notifyPolite, recordViolation, showPrivacyVeil]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      notifyPolite('Trình duyệt không cho phép chuyển toàn màn hình lúc này.');
    }
  };

  if (!isLocked) return null;

  const watermarkText = `${learnerLabel?.trim() || 'Thí sinh'} · ${shareCode || 'STUDYFORGE'} · ${clockText || '--:--'}`;
  const isNearLimit = maxViolations > 0 && violations > 0 && violations < maxViolations;
  const isAtLimit = maxViolations > 0 && violations >= maxViolations;

  return (
    <>
      <div className="exam-sec-watermark" aria-hidden="true">
        {Array.from({ length: 12 }, (_, idx) => (
          <span key={idx}>{watermarkText}</span>
        ))}
      </div>

      {veilOpen && (
        <div className="exam-sec-veil" role="alert">
          <div className="exam-sec-veil-card">
            <strong>Đã kích hoạt màn che bảo mật</strong>
            <p>Phát hiện thao tác chụp màn hình. Nội dung đề thi được làm mờ tạm thời để bảo vệ tính công bằng.</p>
          </div>
        </div>
      )}

      <div className="exam-sec-wrap">
        <div className="exam-sec-bar">
          <div className="exam-sec-status">
            <span className="exam-sec-badge">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              Bảo mật phòng thi đang bật
            </span>
            <span
              className="exam-sec-counter"
              data-warn={(violations > 0 && !isAtLimit) || isNearLimit ? 'true' : undefined}
              data-danger={isAtLimit ? 'true' : undefined}
              role="status"
            >
              {maxViolations > 0
                ? `Rời màn hình: ${violations}/${maxViolations}`
                : `Cảnh báo rời màn hình: ${violations}`}
            </span>
          </div>

          <button
            type="button"
            className="exam-sec-fs-btn"
            onClick={() => void toggleFullscreen()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isFullscreen ? (
                <>
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </>
              ) : (
                <>
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </>
              )}
            </svg>
            <span>{isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</span>
          </button>
        </div>

        {warning && (
          <div className="exam-sec-warn" data-level={warning.level} role="alert">
            <span>{warning.text}</span>
            <button
              type="button"
              className="exam-sec-warn-close"
              onClick={() => setWarning(null)}
              aria-label="Đóng cảnh báo bảo mật"
            >
              ×
            </button>
          </div>
        )}
      </div>
    </>
  );
}
