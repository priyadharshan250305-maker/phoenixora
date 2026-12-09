import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env, isSupabaseAuthConfigured, isSupabaseConfigured } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { PhoenixoraDatabase } from './supabaseDatabase.types';

let serverClient: SupabaseClient<PhoenixoraDatabase> | null = null;
let authClient: SupabaseClient<PhoenixoraDatabase> | null = null;

export function getSupabaseAuthClient(): SupabaseClient<PhoenixoraDatabase> {
  if (!isSupabaseAuthConfigured) {
    throw new AppError('Supabase authentication credentials are not configured.', 503, 'SUPABASE_NOT_CONFIGURED');
  }

  if (!authClient) {
    authClient = createClient<PhoenixoraDatabase>(
      env.SUPABASE_URL,
      env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          autoRefreshToken: false,
          detectSessionInUrl: false,
          persistSession: false,
        },
      }
    );
  }

  return authClient;
}

export function getSupabaseServerClient(): SupabaseClient<PhoenixoraDatabase> {
  if (!isSupabaseConfigured) {
    throw new AppError('Supabase server credentials are not configured.', 503, 'SUPABASE_NOT_CONFIGURED');
  }

  if (!serverClient) {
    serverClient = createClient<PhoenixoraDatabase>(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
  }

  return serverClient;
}

export function isSupabaseServerConfigured(): boolean {
  return isSupabaseConfigured;
}
