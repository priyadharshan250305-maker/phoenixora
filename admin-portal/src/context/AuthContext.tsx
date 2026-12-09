import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AdminLoginChallenge, User } from '@/types';
import { loadAdminProfile } from '@/lib/profile';
import { requireSupabase, supabase } from '@/lib/supabase';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  adminLogin: (email: string, password: string) => Promise<AdminLoginChallenge>;
  verifyAdminMfa: (payload: { factorId: string; challengeId: string; code: string }) => Promise<User>;
  enrollAdminMfa: (payload: {
    factorId: string;
    challengeId: string;
    code: string;
  }) => Promise<{ user: User; recoveryCodes: string[] }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const authActionInProgress = useRef(false);

  const resolveSessionUser = useCallback(async (session: Session): Promise<User> => {
    const client = requireSupabase();
    const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
    if (factorsError) throw factorsError;
    const hasVerifiedFactor = factors.totp.some((factor) => factor.status === 'verified');
    if (hasVerifiedFactor) {
      const { data: assurance, error: assuranceError } =
        await client.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
      if (assuranceError) throw assuranceError;
      if (assurance.currentLevel !== 'aal2') {
        throw new Error('Complete Supabase multi-factor verification to continue.');
      }
    }
    return loadAdminProfile();
  }, []);

  const refreshUser = useCallback(async () => {
    if (!supabase) {
      setUser(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        setUser(null);
        return;
      }
      setUser(await resolveSessionUser(data.session));
    } catch {
      setUser(null);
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
      if (authActionInProgress.current) return;
      if (!session) {
        setUser(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      window.setTimeout(() => {
        void resolveSessionUser(session)
          .then(setUser)
          .catch(() => setUser(null))
          .finally(() => setLoading(false));
      }, 0);
    });

    return () => subscription.unsubscribe();
  }, [refreshUser, resolveSessionUser]);

  const adminLogin = useCallback(async (email: string, password: string) => {
    const client = requireSupabase();
    authActionInProgress.current = true;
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

      const profile = await loadAdminProfile();
      setUser(profile);
      return { mfaRequired: false, user: profile };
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

  const logout = useCallback(async () => {
    try {
      const { error } = await requireSupabase().auth.signOut({ scope: 'local' });
      if (error) throw error;
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: Boolean(user),
        isSuperAdmin: user?.role === 'super_admin',
        adminLogin,
        verifyAdminMfa,
        enrollAdminMfa,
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
