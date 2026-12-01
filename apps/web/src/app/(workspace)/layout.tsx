import { requireUser } from '@/server/auth';
import { redirect } from 'next/navigation';
import { AppSidebar } from '@/components/layout/AppSidebar';
import { AppHeader } from '@/components/layout/AppHeader';
import { WorkspaceMotionShell } from '@/components/layout/WorkspaceMotionShell';
import { LucianAssistant } from '@/components/lucian/LucianAssistant';

export const dynamic = 'force-dynamic';

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect('/sign-in');
  }

  return (
    <div className="app-shell">
      <AppSidebar user={user} />
      <div className="app-main">
        <AppHeader />
        <main className="app-content">
          <WorkspaceMotionShell>{children}</WorkspaceMotionShell>
        </main>
      </div>
      <LucianAssistant userId={user.id} />
    </div>
  );
}
