import { getSupabaseServerClient } from '../services/supabaseServer';

function parseArgument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const userId = parseArgument('--user-id')?.trim();
  const email = parseArgument('--email')?.trim().toLowerCase();
  if (!userId || !email) {
    throw new Error(
      'Usage: npm run provision:supabase-admin -- --user-id <existing-auth-uuid> --email <existing-auth-email>'
    );
  }

  const supabase = getSupabaseServerClient();
  const { data: authData, error: authError } = await supabase.auth.admin.getUserById(userId);
  if (authError) throw new Error(`Could not verify the Supabase Auth user: ${authError.message}`);
  if (!authData.user || authData.user.email?.trim().toLowerCase() !== email) {
    throw new Error('The Supabase Auth UUID and email do not identify the same existing account.');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id,email,account_role')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) throw new Error(`Could not verify the existing profile: ${profileError.message}`);
  if (!profile || profile.email.trim().toLowerCase() !== email) {
    throw new Error('The existing profile does not match the verified Supabase Auth account.');
  }

  if (profile.account_role === 'super_admin') {
    console.log(`Super Admin role is already assigned to ${profile.id}.`);
    return;
  }
  if (profile.account_role !== 'client') {
    throw new Error(`Refusing role assignment because the current role is "${profile.account_role}".`);
  }

  const { data: updatedProfile, error: updateError } = await supabase
    .from('profiles')
    .update({ account_role: 'super_admin' })
    .eq('id', userId)
    .eq('email', profile.email)
    .eq('account_role', 'client')
    .select('id,email,account_role')
    .maybeSingle();
  if (updateError) throw new Error(`Could not assign the Super Admin role: ${updateError.message}`);
  if (!updatedProfile) {
    throw new Error('No profile was updated; the target identity or its role changed during verification.');
  }

  console.log(`Assigned super_admin to verified profile ${updatedProfile.id}.`);
}

main().catch((error: unknown) => {
  console.error('[Supabase Super Admin assignment failed]', error);
  process.exitCode = 1;
});
