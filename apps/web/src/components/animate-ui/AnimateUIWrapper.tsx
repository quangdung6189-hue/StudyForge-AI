'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { getReduceMotionPreference, subscribePreferences } from '@/lib/personalization';

export default function AnimateUIWrapper({
  children,
  tempo = 1,
  initialReduceMotion = false,
}: {
  children: ReactNode;
  tempo?: number;
  initialReduceMotion?: boolean;
}) {
  const reduce = useSyncExternalStore(
    subscribePreferences,
    getReduceMotionPreference,
    () => initialReduceMotion,
  );
  return (
    <AnimateUIProvider tempo={tempo} reducedMotion={reduce ? 'always' : 'user'}>
      {children}
    </AnimateUIProvider>
  );
}
