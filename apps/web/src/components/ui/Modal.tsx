'use client';

import React, { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  labelledBy?: string;
  describedBy?: string;
  role?: 'dialog' | 'alertdialog';
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  backdropClassName?: string;
  showCloseButton?: boolean;
  closeLabel?: string;
  children: React.ReactNode;
}

const openStack: symbol[] = [];
let scrollLockCount = 0;
let savedOverflow = '';

function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  if (scrollLockCount === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedOverflow;
  }
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isElementFocusable(el: HTMLElement): boolean {
  return (
    !el.hasAttribute('disabled') &&
    el.getAttribute('aria-hidden') !== 'true' &&
    !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    el.getClientRects().length > 0 &&
    window.getComputedStyle(el).visibility !== 'hidden'
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementFocusable,
  );
}

const emptySubscribe = () => () => {};

export function Modal({
  open,
  onClose,
  title,
  labelledBy,
  describedBy,
  role = 'dialog',
  closeOnBackdrop = true,
  closeOnEscape = true,
  initialFocusRef,
  className = '',
  backdropClassName = '',
  showCloseButton = false,
  closeLabel = 'Đóng',
  children,
}: ModalProps) {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const autoTitleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const lastExternalFocusRef = useRef<HTMLElement | null>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!mounted || open) return;
    const captureExternalFocus = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && !active.closest('.sf-dialog-backdrop')) {
        lastExternalFocusRef.current = active;
      }
    };
    captureExternalFocus();
    document.addEventListener('focusin', captureExternalFocus, true);
    return () => document.removeEventListener('focusin', captureExternalFocus, true);
  }, [mounted, open]);

  useEffect(() => {
    if (!open || !mounted) return;

    const token = Symbol('sf-modal');
    modalTokenRef.current = token;
    openStack.push(token);
    const active = document.activeElement;
    openerRef.current =
      active instanceof HTMLElement &&
      dialogRef.current &&
      !dialogRef.current.contains(active) &&
      !active.closest('.sf-dialog-backdrop')
        ? active
        : lastExternalFocusRef.current;
    lockBodyScroll();

    const focusTimer = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const preferred = initialFocusRef?.current;
      if (preferred && dialog.contains(preferred) && isElementFocusable(preferred)) {
        preferred.focus();
        return;
      }
      const focusables = getFocusableElements(dialog);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialog.focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openStack[openStack.length - 1] !== token) return;

      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !dialog.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.removeEventListener('keydown', handleKeyDown, true);
      const idx = openStack.lastIndexOf(token);
      if (idx !== -1) openStack.splice(idx, 1);
      unlockBodyScroll();
      const opener = openerRef.current;
      if (opener && opener.isConnected) {
        opener.focus();
      }
    };
  }, [open, mounted, closeOnEscape, initialFocusRef]);

  if (!open || !mounted) return null;

  const resolvedLabelId = labelledBy ?? (title !== undefined ? autoTitleId : undefined);

  return createPortal(
    <div
      className={`ux sf-dialog-backdrop${backdropClassName ? ` ${backdropClassName}` : ''}`}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`sf-dialog${className ? ` ${className}` : ''}`}
        role={role}
        aria-modal="true"
        aria-labelledby={resolvedLabelId}
        aria-describedby={describedBy}
        tabIndex={-1}
      >
        {(title !== undefined || showCloseButton) && (
          <div className="sf-modal-head">
            {title !== undefined ? (
              <h2 id={resolvedLabelId} className="sf-modal-title">
                {title}
              </h2>
            ) : (
              <span />
            )}
            {showCloseButton && (
              <button
                type="button"
                className="sf-share-close"
                onClick={onClose}
                aria-label={closeLabel}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
