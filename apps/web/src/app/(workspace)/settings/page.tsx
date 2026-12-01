import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db, readWithRetry } from '@studyforge/db';
import { hashToken, requireUser, SESSION_COOKIE_NAME } from '@/server/auth';
import { isGoogleAuthConfigured } from '@/server/google-oauth';
import { SettingsClient } from './SettingsClient';
import '../pages.css';
import './settings.css';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  let sessionUser;
  try {
    sessionUser = await requireUser();
  } catch {
    redirect('/sign-in');
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const activeHash = rawToken ? hashToken(rawToken) : null;
  const now = new Date();

  const [row, sessionRows] = await Promise.all([
    readWithRetry(() =>
      db.user.findUnique({
        where: { id: sessionUser.id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          emailVerifiedAt: true,
          passwordHash: true,
          googleSubject: true,
          createdAt: true,
          lastLoginAt: true,
        },
      }),
    ),
    readWithRetry(() =>
      db.session.findMany({
        where: { userId: sessionUser.id, expiresAt: { gt: now } },
        select: { id: true, tokenHash: true, createdAt: true, expiresAt: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ),
  ]);

  if (!row) {
    redirect('/sign-in');
  }

  return (
    <SettingsClient
      initialProfile={{
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        emailVerifiedAt: row.emailVerifiedAt?.toISOString() ?? null,
        hasPassword: Boolean(row.passwordHash),
        googleLinked: Boolean(row.googleSubject),
        googleConfigured: isGoogleAuthConfigured(),
        createdAt: row.createdAt.toISOString(),
        lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      }}
      initialSessions={sessionRows.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        isCurrent: Boolean(activeHash && s.tokenHash === activeHash),
      }))}
    />
  );
}
