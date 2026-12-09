import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AdminLoginChallenge, User } from '@/types';
import { api, setAccessToken } from '@/lib/api';
import { loadOwnProfile } from '@/lib/profile';
import { requireSupabase, supabase } from '@/lib/supabase';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authError: string | null;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  login: (email: string, password: string) => Promise<User>;
  adminLogin: (email: string, password: string) => Promise<AdminLoginChallenge>;
  verifyAdminMfa: (payload: { factorId: string; challengeId: string; code: string }) => Promise<User>;
  enrollAdminMfa: (payload: {
    factorId: string;
    challengeId: string;
    code: string;
  }) => Promise<{ user: User; recoveryCodes: string[] }>;
  register: (payload: {
    name: string;
    username?: string;
    email: string;
    phoneNumber: string;
    password: string;
  }) => Promise<{ user: User; requiresEmailVerification: boolean; message: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function configurationError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unable to load your account.';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const authActionInProgress = useRef(false);
  const resolvedSupabaseSubject = useRef<string | null>(null);

  const resolveSessionUser = useCallback(async (session: Session): Promise<User> => {
    setAccessToken(null);
    if (window.location.pathname.startsWith('/admin')) {
      const client = requireSupabase();
      const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
      if (factorsError) throw factorsError;
      const hasVerifiedFactor = factors.totp.some((factor) => factor.status === 'verified');
      if (hasVerifiedFactor) {
        const { data: assurance, error } =
          await client.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
        if (error) throw error;
        if (assurance.currentLevel !== 'aal2') {
          throw new Error('Complete Supabase multi-factor verification to continue.');
        }
      }
      const { user: adminUser } = await api.admin.me();
      if (adminUser.role !== 'super_admin') {
        throw new Error('Super Admin authorization required.');
      }
      if (adminUser.isSuspended) {
        throw new Error('This Super Admin account is suspended.');
      }
      resolvedSupabaseSubject.current = session.user.id;
      return adminUser;
    }
    const profile = await loadOwnProfile(session.user);
    resolvedSupabaseSubject.current = session.user.id;
    return profile;
  }, []);

  const refreshUser = useCallback(async () => {
    if (!supabase) {
      setUser(null);
      setAuthError('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        setAccessToken(null);
        resolvedSupabaseSubject.current = null;
        setUser(null);
        setAuthError(null);
        return;
      }

      setUser(await resolveSessionUser(data.session));
      setAuthError(null);
    } catch (error) {
      setUser(null);
      setAuthError(configurationError(error));
    } finally {
      setLoading(false);
    }
  }, [resolveSessionUser]);

  useEffect(() => {
    void refreshUser();
    if (!supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setAccessToken(null);
        resolvedSupabaseSubject.current = null;
        setUser(null);
        setAuthError(null);
        setLoading(false);
        return;
      }

      if (
        authActionInProgress.current ||
        (_event === 'SIGNED_IN' &&
          resolvedSupabaseSubject.current === session.user.id) ||
        _event === 'INITIAL_SESSION'
      ) {
        return;
      }

      setLoading(true);
      window.setTimeout(() => {
        void resolveSessionUser(session)
          .then((resolvedUser) => {
            setUser(resolvedUser);
            setAuthError(null);
          })
          .catch((error: unknown) => {
            setUser(null);
            setAuthError(configurationError(error));
          })
          .finally(() => setLoading(false));
      }, 0);
    });

    return () => subscription.unsubscribe();
  }, [refreshUser, resolveSessionUser]);

  const login = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    resolvedSupabaseSubject.current = null;
    setAccessToken(null);
    authActionInProgress.current = true;
    try {
      const { data, error } = await requireSupabase().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      if (!data.session) throw new Error('Supabase did not return an authenticated session.');

      const resolvedUser = await resolveSessionUser(data.session);
      setUser(resolvedUser);
      return resolvedUser;
    } finally {
      authActionInProgress.current = false;
    }
  }, [resolveSessionUser]);

  const adminLogin = useCallback(async (email: string, password: string) => {
    const client = requireSupabase();
    authActionInProgress.current = true;
    setAuthError(null);
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      if (!data.session || !data.user) {
        throw new Error('Supabase did not return an authenticated session.');
      }

      const { data: assurance, error: assuranceError } =
        await client.auth.mfa.getAuthenticatorAssuranceLevel(data.session.access_token);
      if (assuranceError) throw assuranceError;

      const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
      if (factorsError) throw factorsError;
      const verifiedFactor = factors.totp.find((factor) => factor.status === 'verified');
      if (verifiedFactor && assurance.currentLevel !== 'aal2') {
        const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({
          factorId: verifiedFactor.id,
        });
        if (challengeError) throw challengeError;
        return {
          mfaRequired: true,
          factorId: verifiedFactor.id,
          challengeId: challenge.id,
        };
      }

      const { user: adminUser } = await api.admin.me();
      if (adminUser.role !== 'super_admin' || adminUser.isSuspended) {
        throw new Error('Super Admin authorization required.');
      }
      setUser(adminUser);
      return { mfaRequired: false, user: adminUser };
    } catch (error) {
      await client.auth.signOut({ scope: 'local' });
      setUser(null);
      throw error;
    } finally {
      authActionInProgress.current = false;
    }
  }, []);

  const verifyFactor = useCallback(
    async (payload: { factorId: string; challengeId: string; code: string }): Promise<User> => {
      const client = requireSupabase();
      authActionInProgress.current = true;
      try {
        const { error } = await client.auth.mfa.verify({
          factorId: payload.factorId,
          challengeId: payload.challengeId,
          code: payload.code.trim(),
        });
        if (error) throw error;
        const { data, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (!data.session) throw new Error('Supabase did not return a verified session.');
        const verifiedUser = await resolveSessionUser(data.session);
        setUser(verifiedUser);
        setAuthError(null);
        return verifiedUser;
      } finally {
        authActionInProgress.current = false;
      }
    },
    [resolveSessionUser]
  );

  const verifyAdminMfa = useCallback(verifyFactor, [verifyFactor]);

  const enrollAdminMfa = useCallback(
    async (payload: { factorId: string; challengeId: string; code: string }) => ({
      user: await verifyFactor(payload),
      recoveryCodes: [],
    }),
    [verifyFactor]
  );

  const register = useCallback(
    async (payload: {
      name: string;
      username?: string;
      email: string;
      phoneNumber: string;
      password: string;
    }) => {
      setAuthError(null);
      const fullName = payload.name.trim();
      const username = (payload.username || '').trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, '');
      const phoneNumber = payload.phoneNumber.trim();
      if (fullName.length < 2 || fullName.length > 120) {
        throw new Error('Full name must be between 2 and 120 characters.');
      }
      if (!phoneNumber || phoneNumber.length > 50) {
        throw new Error('Enter a phone number of 50 characters or fewer.');
      }
      if (payload.password.length < 8) {
        throw new Error('Password must be at least 8 characters.');
      }

      authActionInProgress.current = true;
      try {
        const { data, error } = await requireSupabase().auth.signUp({
          email: payload.email.trim(),
          password: payload.password,
          options: {
            emailRedirectTo: `${window.location.origin}/verify-email`,
            data: {
              full_name: fullName,
              phone_number: phoneNumber,
              account_role: 'studio_owner',
              ...(username ? { username } : {}),
            },
          },
        });
        if (error) throw error;
        if (!data.user) throw new Error('Supabase did not return a registered user.');
        const duplicateEmail = !data.session && Array.isArray(data.user.identities) && data.user.identities.length === 0;

        if (data.session) {
          const profile = await resolveSessionUser(data.session);
          setUser(profile);
          return {
            user: profile,
            requiresEmailVerification: false,
            message: 'Your account has been created.',
          };
        }

        const unverifiedUser: User = {
          id: data.user.id,
          name: fullName,
          email: data.user.email || payload.email.trim(),
          role: 'client',
          phoneNumber,
          isVerified: false,
        };
        return {
          user: unverifiedUser,
          requiresEmailVerification: true,
          message: duplicateEmail
            ? 'If this email can be registered, Supabase will send a confirmation link. If you already have an account, sign in instead.'
            : 'Account created. Check your email for a Supabase confirmation link.',
        };
      } finally {
        authActionInProgress.current = false;
      }
    },
    [resolveSessionUser]
  );

  const logout = useCallback(async () => {
    try {
      const { error } = await requireSupabase().auth.signOut({ scope: 'local' });
      if (error) throw error;
    } finally {
      setAccessToken(null);
      resolvedSupabaseSubject.current = null;
      setUser(null);
      setAuthError(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
        isAuthenticated: Boolean(user),
        isSuperAdmin: user?.role === 'super_admin',
        login,
        adminLogin,
        verifyAdminMfa,
        enrollAdminMfa,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
