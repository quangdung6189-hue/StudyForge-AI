import { redirect } from 'next/navigation';

export default async function ResetPasswordRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === 'string' ? params.token : '';
  const query = token ? `&token=${encodeURIComponent(token)}` : '';
  redirect(`/sign-in?mode=reset-password${query}`);
}
