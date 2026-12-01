'use client';

import React, { createContext, useContext } from 'react';

export type InitialTheme = 'light' | 'dark' | undefined;

const ThemeContext = createContext<InitialTheme>(undefined);

export function ThemeProvider({
  initialTheme,
  children,
}: {
  initialTheme: InitialTheme;
  children: React.ReactNode;
}) {
  return <ThemeContext.Provider value={initialTheme}>{children}</ThemeContext.Provider>;
}

export function useInitialTheme(): InitialTheme {
  return useContext(ThemeContext);
}
