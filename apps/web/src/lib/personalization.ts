'use client';

export type ThemePreference = 'system' | 'light' | 'dark';
export type AccentPreference = 'indigo' | 'emerald' | 'sky' | 'amber';
export type FontScalePreference = 'normal' | 'large' | 'xlarge';

export interface StudyPrefs {
  autoRemindTimer: boolean;
  autoShowExplanation: boolean;
}

const PREFS_KEY = 'sf_study_prefs_v1';
const listeners = new Set<() => void>();

export function notifyPreferenceListeners() {
  listeners.forEach((fn) => fn());
}

export function subscribePreferences(callback: () => void) {
  listeners.add(callback);
  const media =
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  media?.addEventListener('change', callback);
  return () => {
    listeners.delete(callback);
    media?.removeEventListener('change', callback);
  };
}

function writeCookie(name: string, value: string | null) {
  if (typeof document === 'undefined') return;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  if (value === null) {
    document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } else {
    document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }
}

export function getThemePreference(): ThemePreference {
  if (typeof document === 'undefined') return 'system';
  const t = document.documentElement.dataset.theme;
  return t === 'light' || t === 'dark' ? t : 'system';
}

export function getIsDarkSnapshot(): boolean {
  if (typeof document === 'undefined') return false;
  const t = document.documentElement.dataset.theme;
  if (t === 'dark') return true;
  if (t === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function setThemePreference(pref: ThemePreference) {
  if (typeof document === 'undefined') return;
  if (pref === 'system') {
    delete document.documentElement.dataset.theme;
    writeCookie('sf-theme', null);
  } else {
    document.documentElement.dataset.theme = pref;
    writeCookie('sf-theme', pref);
  }
  notifyPreferenceListeners();
}

export function getAccentPreference(): AccentPreference {
  if (typeof document === 'undefined') return 'indigo';
  const a = document.documentElement.dataset.accent;
  return a === 'emerald' || a === 'sky' || a === 'amber' ? a : 'indigo';
}

export function setAccentPreference(accent: AccentPreference) {
  if (typeof document === 'undefined') return;
  if (accent === 'indigo') {
    delete document.documentElement.dataset.accent;
    writeCookie('sf-accent', null);
  } else {
    document.documentElement.dataset.accent = accent;
    writeCookie('sf-accent', accent);
  }
  notifyPreferenceListeners();
}

export function getFontScalePreference(): FontScalePreference {
  if (typeof document === 'undefined') return 'normal';
  const s = document.documentElement.dataset.fontScale;
  return s === 'large' || s === 'xlarge' ? s : 'normal';
}

export function setFontScalePreference(scale: FontScalePreference) {
  if (typeof document === 'undefined') return;
  if (scale === 'normal') {
    delete document.documentElement.dataset.fontScale;
    writeCookie('sf-font-scale', null);
  } else {
    document.documentElement.dataset.fontScale = scale;
    writeCookie('sf-font-scale', scale);
  }
  notifyPreferenceListeners();
}

export function getReduceMotionPreference(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dataset.reduceMotion === 'true';
}

export function setReduceMotionPreference(enabled: boolean) {
  if (typeof document === 'undefined') return;
  if (enabled) {
    document.documentElement.dataset.reduceMotion = 'true';
    writeCookie('sf-motion', 'reduce');
  } else {
    delete document.documentElement.dataset.reduceMotion;
    writeCookie('sf-motion', null);
  }
  notifyPreferenceListeners();
}

export function readStudyPrefs(): StudyPrefs {
  if (typeof window === 'undefined') {
    return { autoRemindTimer: true, autoShowExplanation: true };
  }
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { autoRemindTimer: true, autoShowExplanation: true };
    const parsed = JSON.parse(raw) as Partial<StudyPrefs>;
    return {
      autoRemindTimer: parsed.autoRemindTimer !== false,
      autoShowExplanation: parsed.autoShowExplanation !== false,
    };
  } catch {
    return { autoRemindTimer: true, autoShowExplanation: true };
  }
}

export function saveStudyPrefs(next: StudyPrefs) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
  notifyPreferenceListeners();
}
