import type { User as SupabaseUser } from '@supabase/supabase-js';
import { User } from '@/types';
import { api } from '@/lib/api';
import { requireSupabase } from '@/lib/supabase';

const PROFILE_COLUMNS = 'id,email,full_name,phone_number,created_at,updated_at';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  created_at: string;
  updated_at: string;
}

export async function loadOwnProfile(authUser: SupabaseUser): Promise<User> {
  const { data, error } = await requireSupabase()
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', authUser.id)
    .single();

  if (error) {
    throw new Error(`Could not load your profile: ${error.message}`);
  }

  let profile: UserProfile = data;
  const signupPhone =
    typeof authUser.user_metadata?.phone_number === 'string'
      ? authUser.user_metadata.phone_number.trim()
      : '';

  if (!profile.phone_number && signupPhone) {
    const { data: updatedProfile, error: updateError } = await requireSupabase()
      .from('profiles')
      .update({ phone_number: signupPhone })
      .eq('id', authUser.id)
      .select(PROFILE_COLUMNS)
      .single();

    if (updateError) {
      throw new Error(`Could not save your phone number: ${updateError.message}`);
    }
    profile = updatedProfile;
  }

  let backendUser: User | null = null;
  try {
    const res = await api.auth.me();
    backendUser = res.user;
  } catch {
    backendUser = null;
  }

  return {
    id: authUser.id,
    name: profile.full_name || String(authUser.user_metadata?.full_name || authUser.email || ''),
    email: authUser.email || profile.email,
    role: backendUser?.role || 'client',
    studioName: backendUser?.studioName,
    planId: backendUser?.planId,
    isVerified: Boolean(authUser.email_confirmed_at),
    isSuspended: backendUser?.isSuspended,
    createdAt: profile.created_at,
    updatedAt: profile.updated_at,
    phoneNumber: profile.phone_number || '',
  };
}

export async function updateOwnProfile(input: {
  fullName: string;
  phoneNumber: string;
}): Promise<UserProfile> {
  const fullName = input.fullName.trim();
  const phoneNumber = input.phoneNumber.trim();
  if (fullName.length < 2 || fullName.length > 120) {
    throw new Error('Full name must be between 2 and 120 characters.');
  }
  if (phoneNumber.length > 50) {
    throw new Error('Phone number must be 50 characters or fewer.');
  }
  if (!phoneNumber) {
    throw new Error('Phone number is required.');
  }

  const client = requireSupabase();
  const { data: authData, error: authError } = await client.auth.getUser();
  if (authError) {
    throw new Error(`Could not verify your account: ${authError.message}`);
  }
  if (!authData.user) {
    throw new Error('You must be signed in to update your profile.');
  }

  const { error: metadataError } = await client.auth.updateUser({
    data: { full_name: fullName, phone_number: phoneNumber },
  });
  if (metadataError) {
    throw new Error(`Could not update your account name: ${metadataError.message}`);
  }

  const { data, error } = await client
    .from('profiles')
    .update({
      full_name: fullName,
      phone_number: phoneNumber || null,
    })
    .eq('id', authData.user.id)
    .select(PROFILE_COLUMNS)
    .single();

  if (error) {
    throw new Error(`Could not save your profile: ${error.message}`);
  }

  const profile: UserProfile = data;
  return profile;
}
