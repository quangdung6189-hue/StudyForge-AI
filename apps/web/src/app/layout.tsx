import type { Metadata, Viewport } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import 'katex/dist/katex.min.css';
import './globals.css';
import './ux-system.css';
import { cookies } from 'next/headers';
import AnimateUIWrapper from '@/components/animate-ui/AnimateUIWrapper';
import { UXEffects } from '@/components/layout/UXEffects';
import { FeedbackProvider } from '@/components/ui/Feedback';
import { ThemeProvider } from '@/components/lucian/ThemeContext';

// Self-hosted at build time (no render-blocking request to Google, no layout shift on swap).
const sans = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800', '900'],
  display: 'swap',
  variable: '--font-sans',
});

export const metadata: Metadata = {
  title: 'StudyForge AI',
  description: 'Private study and assessment workspace',
  icons: {
    icon: '/icon.svg',
  },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F8FAFC' },
    { media: '(prefers-color-scheme: dark)', color: '#0B1120' },
  ],
};
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const value = cookieStore.get('sf-theme')?.value;
  const theme = value === 'dark' || value === 'light' ? value : undefined;
  const accentVal = cookieStore.get('sf-accent')?.value;
  const accent =
    accentVal === 'emerald' || accentVal === 'sky' || accentVal === 'amber'
      ? accentVal
      : undefined;
  const fontScaleVal = cookieStore.get('sf-font-scale')?.value;
  const fontScale =
    fontScaleVal === 'large' || fontScaleVal === 'xlarge' ? fontScaleVal : undefined;
  const reduceMotion = cookieStore.get('sf-motion')?.value === 'reduce';

  return (
    <html
      lang="vi"
      data-theme={theme}
      data-accent={accent}
      data-font-scale={fontScale}
      data-reduce-motion={reduceMotion ? 'true' : undefined}
      className={sans.variable}
      suppressHydrationWarning
    >
      <body>
        <ThemeProvider initialTheme={theme}>
          <UXEffects />
          <AnimateUIWrapper initialReduceMotion={reduceMotion}>
            <FeedbackProvider>{children}</FeedbackProvider>
          </AnimateUIWrapper>
        </ThemeProvider>
      </body>
    </html>
  );
}
