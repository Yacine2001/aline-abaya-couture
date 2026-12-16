import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function ProtectedAdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect('/admin/login?reason=missing-config');
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/admin/login');
  return children;
}
