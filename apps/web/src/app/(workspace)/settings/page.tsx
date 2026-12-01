import { redirect } from 'next/navigation';
import { db, readWithRetry } from '@studyforge/db';
import { requireUser } from '@/server/auth';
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

  const row = await readWithRetry(() =>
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
  );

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
    />
  );
}
