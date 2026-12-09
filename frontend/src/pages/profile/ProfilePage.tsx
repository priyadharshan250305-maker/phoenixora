import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, LogOut, Save, UserRound } from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { updateOwnProfile } from '@/lib/profile';
import { requireSupabase } from '@/lib/supabase';

export const ProfilePage: React.FC = () => {
  const { user, logout, refreshUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailMessage, setEmailMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setFullName(user?.name || '');
    setEmail(user?.email || '');
    setPhoneNumber(user?.phoneNumber || '');
  }, [user]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSavingProfile(true);
    try {
      await updateOwnProfile({ fullName, phoneNumber });
      await refreshUser();
      toast('Profile saved', { description: 'Your profile details were updated.', variant: 'success' });
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Unable to save your profile.';
      setError(message);
      toast('Profile update failed', { description: message, variant: 'error' });
    } finally {
      setSavingProfile(false);
    }
  };

  const requestEmailChange = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setEmailMessage('');
    setSavingEmail(true);
    try {
      const { error: updateError } = await requireSupabase().auth.updateUser({ email: email.trim() });
      if (updateError) throw updateError;
      setEmailMessage('Supabase sent a confirmation link. Your email changes after you confirm it.');
      toast('Confirmation sent', { description: 'Confirm the email change using the link from Supabase.', variant: 'success' });
    } catch (emailError) {
      const message = emailError instanceof Error ? emailError.message : 'Unable to request an email change.';
      setError(message);
      toast('Email update failed', { description: message, variant: 'error' });
    } finally {
      setSavingEmail(false);
    }
  };

  const signOut = async () => {
    try {
      await logout();
      navigate('/', { replace: true });
    } catch (logoutError) {
      const message = logoutError instanceof Error ? logoutError.message : 'Unable to sign out.';
      setError(message);
    }
  };

  return (
    <div className="min-h-screen bg-[#080B14] bg-phoenix-glow px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <header className="mb-8 flex items-center justify-between gap-4">
          <Link to="/">
            <PhoenixLogo size="md" showTagline={false} />
          </Link>
          <button type="button" onClick={() => void signOut()} className="btn-secondary px-3 py-2 text-xs">
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </header>

        <main className="glass-panel border-white/15 p-6 sm:p-8">
          <Link to="/" className="mb-6 inline-flex items-center gap-2 text-xs text-[#94A3B8] hover:text-[#F8FAFC]">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>

          <div className="mb-8 flex items-start gap-4">
            <div className="rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3 text-[#FBBF24]">
              <UserRound className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[#F8FAFC]">Your Profile</h1>
              <p className="mt-1 text-sm text-[#94A3B8]">Manage the personal details saved to your account.</p>
            </div>
          </div>

          {error && (
            <div className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={saveProfile} className="space-y-5">
            <div>
              <label htmlFor="full-name" className="mb-1.5 block text-xs font-medium text-[#94A3B8]">
                Full Name
              </label>
              <input
                id="full-name"
                required
                maxLength={120}
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                className="input-field"
                autoComplete="name"
              />
            </div>

            <div>
              <label htmlFor="phone-number" className="mb-1.5 block text-xs font-medium text-[#94A3B8]">
                Phone Number
              </label>
              <input
                id="phone-number"
                type="tel"
                maxLength={50}
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
                className="input-field"
                autoComplete="tel"
              />
            </div>

            <button type="submit" disabled={savingProfile} className="btn-primary justify-center px-5 py-3">
              <Save className="h-4 w-4" />
              {savingProfile ? 'Saving…' : 'Save Profile'}
            </button>
          </form>

          <section className="mt-9 border-t border-white/10 pt-7">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Email Address</h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Password and email credentials are managed by Supabase Auth.
            </p>
            <form onSubmit={requestEmailChange} className="mt-4 space-y-3">
              <div>
                <label htmlFor="account-email" className="mb-1.5 block text-xs font-medium text-[#94A3B8]">
                  Email
                </label>
                <input
                  id="account-email"
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="input-field"
                  autoComplete="email"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={savingEmail || email.trim().toLowerCase() === user?.email.toLowerCase()}
                  className="btn-secondary justify-center px-4 py-2.5 text-xs"
                >
                  {savingEmail ? 'Sending…' : 'Request Email Change'}
                </button>
                {user?.isVerified && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Verified
                  </span>
                )}
              </div>
              {emailMessage && <p className="text-xs text-emerald-300">{emailMessage}</p>}
            </form>
          </section>
        </main>
      </div>
    </div>
  );
};
