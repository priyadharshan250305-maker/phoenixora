import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { requireSupabase } from '@/lib/supabase';

const AuthShell: React.FC<{
  title: string;
  subtitle: string;
  children: React.ReactNode;
}> = ({ title, subtitle, children }) => (
  <div className="min-h-screen bg-[#080B14] bg-phoenix-glow flex flex-col justify-center py-12 px-4 sm:px-6">
    <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
      <Link to="/" className="inline-flex justify-center">
        <PhoenixLogo size="lg" showTagline />
      </Link>
      <h1 className="mt-6 text-2xl sm:text-3xl font-extrabold text-[#F8FAFC]">{title}</h1>
      <p className="mt-2 text-sm text-[#94A3B8]">{subtitle}</p>
    </div>

    <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
      <div className="glass-panel p-6 sm:p-8 border-white/15">{children}</div>
      <p className="mt-6 text-center text-xs text-[#94A3B8]">
        <Link to="/" className="hover:text-[#F59E0B] transition-colors">
          ← Back to PHOENIXORA Home
        </Link>
      </p>
    </div>
  </div>
);

export const LoginPage: React.FC = () => {
  const { login, user, isAuthenticated, authError } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = location.state as { notice?: string } | null;
  const notice = routeState?.notice;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    navigate(user.role === 'super_admin' ? '/admin' : '/studio/dashboard', { replace: true });
  }, [isAuthenticated, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const u = await login(email.trim(), password);
      toast('Welcome back', {
        description: `Signed in as ${u.name || u.email}`,
        variant: 'success',
      });
      navigate(u.role === 'super_admin' ? '/admin' : '/studio/dashboard', { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid email or password';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Sign in to PHOENIXORA" subtitle="Access your personal account">
      <form onSubmit={handleSubmit} className="space-y-4">
        {notice && (
          <div className="rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/30 p-3 text-xs text-blue-200">
            {notice}
          </div>
        )}
        {(error || authError) && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2.5 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error || authError}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Email Address</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="input-field"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-[#94A3B8]">Password</label>
            <Link to="/forgot-password" className="text-xs text-[#F59E0B] hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              type={showPw ? 'text' : 'password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="input-field pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F8FAFC]"
              aria-label="Toggle password visibility"
            >
              {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
          {submitting ? 'Signing in…' : 'Sign In'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>

      <p className="mt-6 text-center text-xs text-[#94A3B8]">
        New to PHOENIXORA?{' '}
        <Link to="/register" className="text-[#F59E0B] font-semibold hover:underline">
          Create a personal account
        </Link>
      </p>
    </AuthShell>
  );
};

export const RegisterPage: React.FC = () => {
  const { register, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    name: '',
    username: '',
    email: '',
    phoneNumber: '',
    password: '',
    confirmPassword: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await register({
        name: form.name.trim(),
        username: form.username.trim(),
        email: form.email.trim(),
        phoneNumber: form.phoneNumber.trim(),
        password: form.password,
      });
      toast(res.requiresEmailVerification ? 'Check your email' : 'Account created', {
        description: res.message,
        variant: 'success',
      });
      if (!res.requiresEmailVerification) {
        await logout();
      }
      navigate('/login', { replace: true, state: { notice: res.message } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your PHOENIXORA account"
      subtitle="Create a secure personal account"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2.5 text-xs text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Full Name *</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Meera Nair"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Username</label>
            <input
              type="text"
              maxLength={50}
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="meeranair"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Email Address *</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="meera@example.com"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Phone Number *</label>
            <input
              type="tel"
              required
              maxLength={50}
              autoComplete="tel"
              value={form.phoneNumber}
              onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
              placeholder="Phone number"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Password *</label>
            <input
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Minimum 8 characters"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Confirm Password *</label>
            <input
              type="password"
              required
              minLength={8}
              value={form.confirmPassword}
              onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
              placeholder="Re-enter your password"
              className="input-field"
            />
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
            {submitting ? 'Creating Account…' : 'Create Account'}
            <ArrowRight className="w-4 h-4" />
          </button>
      </form>

      <p className="mt-6 text-center text-xs text-[#94A3B8]">
        Already have an account?{' '}
        <Link to="/login" className="text-[#F59E0B] font-semibold hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
};

export const ForgotPasswordPage: React.FC = () => {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setSent(true);
      toast('Reset link requested', {
        description: 'Check your email inbox for password reset instructions.',
        variant: 'success',
      });
    } catch (err) {
      toast('Request failed', {
        description: err instanceof Error ? err.message : 'Unable to process request',
        variant: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Reset your password" subtitle="Enter your account email to receive a reset link">
      {sent ? (
        <div className="text-center space-y-4 py-4">
          <CheckCircle2 className="w-11 h-11 text-emerald-400 mx-auto" />
          <p className="text-sm text-[#94A3B8]">
            If an account matches <span className="text-[#F8FAFC] font-semibold">{email}</span>, Supabase has sent
            password reset instructions.
          </p>
          <Link to="/login" className="btn-secondary w-full justify-center">
            Return to Login
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="input-field"
            />
          </div>
          <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
            <KeyRound className="w-4 h-4" />
            {submitting ? 'Sending Reset Link…' : 'Send Reset Link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
};

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const { error: updateError } = await requireSupabase().auth.updateUser({ password });
      if (updateError) throw updateError;
      toast('Password updated', {
        description: 'Your Supabase password has been updated.',
        variant: 'success',
      });
      navigate('/login', { replace: true, state: { notice: 'Password updated. Sign in with your new password.' } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle="Set a new password for your PHOENIXORA account">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}
        <div>
          <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">New Password</label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className="input-field"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Confirm Password</label>
          <input
            type="password"
            required
            minLength={8}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Re-enter password"
            className="input-field"
          />
        </div>
        <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
          {submitting ? 'Updating Password…' : 'Update Password'}
        </button>
      </form>
    </AuthShell>
  );
};

export const VerifyEmailPage: React.FC = () => {
  const { user, loading, authError } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    if (loading || !user?.isVerified) return;
    toast('Email verified', {
      description: 'Your email is confirmed. Sign in to continue.',
      variant: 'success',
    });
    navigate('/login', {
      replace: true,
      state: { notice: 'Email verified. You can now sign in to PHOENIXORA.' },
    });
  }, [loading, user?.isVerified, navigate, toast]);

  return (
    <AuthShell title="Email Verification" subtitle="Confirm your PHOENIXORA account email">
      {loading && (
        <div className="py-8 text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#F59E0B] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-[#94A3B8]">Checking your Supabase session…</p>
        </div>
      )}

      {!loading && user?.isVerified && (
        <div className="py-6 text-center space-y-4">
          <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
          <h2 className="text-lg font-bold">Email Verified</h2>
          <p className="text-sm text-[#94A3B8]">Your Supabase Auth email is confirmed.</p>
          <Link to="/login" className="btn-primary w-full justify-center">
            Continue to PHOENIXORA
          </Link>
        </div>
      )}

      {!loading && !user?.isVerified && (
        <div className="space-y-4">
          {authError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
              {authError}
            </div>
          )}
          <p className="text-sm text-[#94A3B8]">
            Open the confirmation link sent by Supabase Auth. If you have not received it, register again or contact
            support.
          </p>
          <Link to="/login" className="btn-primary w-full justify-center py-3">
            Back to Sign In
          </Link>
        </div>
      )}
    </AuthShell>
  );
};
