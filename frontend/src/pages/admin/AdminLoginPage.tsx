import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Terminal,
  UserPlus,
} from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';

type LoginStep = 'credentials' | 'verify' | 'enroll' | 'recovery_codes' | 'bootstrap' | 'recover';

export const AdminLoginPage: React.FC = () => {
  const { adminLogin, verifyAdminMfa, enrollAdminMfa, isAuthenticated, isSuperAdmin } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const targetRoute = from && from.startsWith('/admin') && from !== '/admin/login' ? from : '/admin';

  const [step, setStep] = useState<LoginStep>('credentials');
  const status = { bootstrapAvailable: false, recoveryEnabled: false };

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);

  const [bootstrapToken, setBootstrapToken] = useState('');
  const [ownerName, setOwnerName] = useState('');

  const [recoveryToken, setRecoveryToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [factorId, setFactorId] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [manualSecret, setManualSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [qrCode, setQrCode] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (isAuthenticated && isSuperAdmin && step === 'credentials') {
      navigate(targetRoute, { replace: true });
    }
  }, [isAuthenticated, isSuperAdmin, step, targetRoute, navigate]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      toast('Clipboard copy failed', { variant: 'error' });
    }
  };

  const switchTopMode = (next: 'credentials' | 'bootstrap' | 'recover') => {
    setError('');
    setNotice('');
    setShowPw(false);
    setStep(next);
  };

  const resetToCredentials = () => {
    setStep('credentials');
    setFactorId('');
    setChallengeId('');
    setManualSecret('');
    setOtpauthUrl('');
    setQrCode('');
    setMfaCode('');
    setRecoveryCodes([]);
    setError('');
    setNotice('');
  };

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const challenge = await adminLogin(email.trim(), password);
      if (challenge.user) {
        toast('Supabase Super Admin session verified', {
          description: `Authenticated as ${challenge.user.name || challenge.user.email}`,
          variant: 'success',
        });
        navigate(targetRoute, { replace: true });
        return;
      }
      if (!challenge.factorId || !challenge.challengeId) {
        throw new Error('Supabase did not return an MFA challenge.');
      }
      setFactorId(challenge.factorId);
      setChallengeId(challenge.challengeId);
      setMfaCode('');
      if (challenge.mfaEnrollmentRequired) {
        setManualSecret(challenge.manualSecret || '');
        setOtpauthUrl(challenge.otpauthUrl || '');
        setQrCode(challenge.qrCode || '');
        setStep('enroll');
      } else if (challenge.mfaRequired) {
        setStep('verify');
      } else {
        throw new Error('Unexpected authentication response.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Access denied');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (password.length < 12) {
      setError('Password must be at least 12 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const challenge = await api.admin.bootstrap({
        bootstrapToken: bootstrapToken.trim(),
        name: ownerName.trim(),
        email: email.trim(),
        password,
      });
      if (!challenge.factorId || !challenge.challengeId) {
        throw new Error('Supabase did not return an MFA enrollment challenge.');
      }
      setBootstrapToken('');
      setPassword('');
      setFactorId(challenge.factorId);
      setChallengeId(challenge.challengeId);
      setManualSecret(challenge.manualSecret || '');
      setOtpauthUrl(challenge.otpauthUrl || '');
      setQrCode(challenge.qrCode || '');
      setMfaCode('');
      setStep('enroll');
      toast('Owner account initialized — complete MFA enrollment', { variant: 'success' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Owner bootstrap failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (newPassword.length < 12) {
      setError('New password must be at least 12 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.admin.recover({
        recoveryToken: recoveryToken.trim(),
        email: email.trim(),
        code: mfaCode.trim(),
        newPassword,
      });
      setRecoveryToken('');
      setNewPassword('');
      setMfaCode('');
      setPassword('');
      setStep('credentials');
      setNotice(res.message || 'Super Admin password updated. Sign in with your new password.');
      toast('Super Admin password updated', { variant: 'success' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password recovery failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const u = await verifyAdminMfa({ factorId, challengeId, code: mfaCode.trim() });
      toast('Super Admin session verified', {
        description: `Authenticated as ${u.name || u.email}`,
        variant: 'success',
      });
      navigate(targetRoute, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid MFA verification code');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnrollMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const { user: verifiedUser } = await enrollAdminMfa({
        factorId,
        challengeId,
        code: mfaCode.trim(),
      });
      toast('Supabase authenticator enrolled and verified', {
        description: `Authenticated as ${verifiedUser.name || verifiedUser.email}`,
        variant: 'success',
      });
      navigate(targetRoute, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid authenticator code');
    } finally {
      setSubmitting(false);
    }
  };

  const showModeTabs =
    (status.bootstrapAvailable || status.recoveryEnabled) &&
    (step === 'credentials' || step === 'bootstrap' || step === 'recover');

  return (
    <div className="min-h-screen bg-[#080B14] bg-phoenix-glow flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#3B82F6]/10 border border-[#3B82F6]/30 text-[#60A5FA] text-xs font-semibold mb-5">
          <ShieldCheck className="w-3.5 h-3.5" />
          PHOENIXORA PLATFORM OWNER CONTROL
        </div>
        <div className="flex justify-center">
          <PhoenixLogo size="lg" />
        </div>
        <h1 className="mt-5 text-2xl sm:text-3xl font-extrabold text-[#F8FAFC]">
          {step === 'credentials' && 'Super Admin Sign In'}
          {step === 'bootstrap' && 'Initial Owner Setup'}
          {step === 'recover' && 'Recover Super Admin Password'}
          {step === 'verify' && 'Two-Factor Verification'}
          {step === 'enroll' && 'Set Up Authenticator'}
          {step === 'recovery_codes' && 'Save Recovery Codes'}
        </h1>
        <p className="mt-1.5 text-sm text-[#94A3B8]">
          {step === 'credentials' && 'Restricted access. Only authorized platform owners may sign in here.'}
          {step === 'bootstrap' && 'One-time setup using the server bootstrap token. MFA enrollment follows immediately.'}
          {step === 'recover' && 'Reset credentials using a server recovery token and valid MFA code.'}
          {step === 'verify' && 'Enter the 6-digit code from your authenticator app or a recovery code.'}
          {step === 'enroll' && 'MFA is mandatory for Super Admin accounts. Add this key to your authenticator app.'}
          {step === 'recovery_codes' && 'Store these one-time recovery codes in a secure password manager.'}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="glass-panel p-6 sm:p-8 border-[#3B82F6]/25">
          {showModeTabs && (
            <div className="mb-5 flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#080B14] border border-white/10 text-xs">
              <button
                type="button"
                onClick={() => switchTopMode('credentials')}
                className={`flex-1 py-1.5 px-2.5 rounded-lg font-semibold transition-colors ${
                  step === 'credentials'
                    ? 'bg-[#F59E0B] text-[#080B14]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Sign In
              </button>
              {status.bootstrapAvailable && (
                <button
                  type="button"
                  onClick={() => switchTopMode('bootstrap')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-semibold transition-colors ${
                    step === 'bootstrap'
                      ? 'bg-[#F59E0B] text-[#080B14]'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  Initial Owner Setup
                </button>
              )}
              {status.recoveryEnabled && (
                <button
                  type="button"
                  onClick={() => switchTopMode('recover')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-semibold transition-colors ${
                    step === 'recover'
                      ? 'bg-[#F59E0B] text-[#080B14]'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  Recover Password
                </button>
              )}
            </div>
          )}

          {notice && (
            <div className="mb-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-start gap-2.5 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex items-start gap-2.5 text-xs text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'credentials' && (
            <form onSubmit={handleCredentialsSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Platform Admin Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="input-field"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Password</label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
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
                <Lock className="w-4 h-4" />
                {submitting ? 'Verifying Clearance…' : 'Continue to MFA Verification'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          {step === 'bootstrap' && (
            <form onSubmit={handleBootstrapSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">One-Time Setup Token</label>
                <input
                  type="password"
                  required
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  placeholder="Enter server ADMIN_BOOTSTRAP_TOKEN"
                  className="input-field font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Owner Name</label>
                <input
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Platform Owner"
                  className="input-field"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Platform Admin Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="input-field"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Password (min 12 chars)
                </label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    minLength={12}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 12 characters"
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
                <UserPlus className="w-4 h-4" />
                {submitting ? 'Initializing Owner…' : 'Create Owner & Set Up MFA'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          {step === 'recover' &&
            (status.recoveryEnabled ? (
              <form onSubmit={handleRecoverSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Recovery Token</label>
                  <input
                    type="password"
                    required
                    value={recoveryToken}
                    onChange={(e) => setRecoveryToken(e.target.value)}
                    placeholder="Enter server ADMIN_RECOVERY_TOKEN"
                    className="input-field font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Admin Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className="input-field"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    6-Digit Authenticator or Recovery Code
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="one-time-code"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456"
                    maxLength={24}
                    className="input-field font-mono text-center tracking-widest"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    New Password (min 12 chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showPw ? 'text' : 'password'}
                      required
                      minLength={12}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 12 characters"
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
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Updating Credentials…' : 'Reset Super Admin Password'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-2.5 text-xs text-[#94A3B8]">
                  <div className="flex items-center gap-2 text-[#F8FAFC] font-semibold">
                    <Terminal className="w-4 h-4 text-[#F59E0B]" />
                    <span>Server-Gated Password Recovery</span>
                  </div>
                  <p>
                    Web-based password recovery is disabled because <code className="text-[#F8FAFC]">ADMIN_RECOVERY_TOKEN</code> is not configured on the backend.
                  </p>
                  <p>
                    To recover or rotate Super Admin credentials, set <code className="text-[#F8FAFC]">ADMIN_RECOVERY_TOKEN</code> (24+ chars) in the backend environment or run the provisioning CLI on the server:
                  </p>
                  <pre className="rounded-lg bg-black/50 border border-white/10 p-2.5 font-mono text-[11px] text-[#60A5FA] overflow-x-auto">
                    npx.cmd tsx src/scripts/provisionAdmin.ts
                  </pre>
                </div>

                <button
                  type="button"
                  onClick={() => switchTopMode('credentials')}
                  className="btn-secondary w-full justify-center text-xs py-2.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </div>
            ))}

          {step === 'verify' && (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Authenticator Code or Recovery Code
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  maxLength={24}
                  className="input-field font-mono text-center tracking-widest text-base"
                />
              </div>

              <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
                <KeyRound className="w-4 h-4" />
                {submitting ? 'Verifying Code…' : 'Verify & Open Console'}
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={resetToCredentials}
                className="w-full flex items-center justify-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#F8FAFC] pt-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to credentials
              </button>
            </form>
          )}

          {step === 'enroll' && (
            <form onSubmit={handleEnrollMfa} className="space-y-4">
              {manualSecret && (
                <div className="rounded-xl bg-[#080B14] border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#94A3B8]">
                    <span>Manual Setup Key</span>
                    <button
                      type="button"
                      onClick={() => void copyValue('secret', manualSecret)}
                      className="inline-flex items-center gap-1 text-[#F59E0B] hover:underline"
                    >
                      {copiedKey === 'secret' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'secret' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="font-mono text-xs text-[#F8FAFC] break-all select-all">{manualSecret}</p>
                </div>
              )}

              {qrCode && (
                <div className="flex justify-center rounded-xl bg-white p-3">
                  <img src={qrCode} alt="Supabase authenticator setup QR code" className="h-48 w-48" />
                </div>
              )}

              {otpauthUrl && (
                <div className="rounded-xl bg-[#080B14] border border-white/10 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#94A3B8]">
                    <span>OTPAuth URI</span>
                    <button
                      type="button"
                      onClick={() => void copyValue('uri', otpauthUrl)}
                      className="inline-flex items-center gap-1 text-[#60A5FA] hover:underline"
                    >
                      {copiedKey === 'uri' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'uri' ? 'Copied' : 'Copy URI'}
                    </button>
                  </div>
                  <p className="font-mono text-[11px] text-[#94A3B8] break-all select-all">{otpauthUrl}</p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  6-Digit Verification Code
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  maxLength={16}
                  className="input-field font-mono text-center tracking-widest text-base"
                />
              </div>

              <button type="submit" disabled={submitting} className="btn-primary w-full justify-center py-3">
                <ShieldCheck className="w-4 h-4" />
                {submitting ? 'Enrolling MFA…' : 'Confirm & Enable MFA'}
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={resetToCredentials}
                className="w-full flex items-center justify-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#F8FAFC] pt-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to credentials
              </button>
            </form>
          )}

          {step === 'recovery_codes' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200">
                Save these one-time recovery codes now. They will not be displayed again.
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#080B14] border border-white/10 p-3.5">
                {recoveryCodes.map((code) => (
                  <div
                    key={code}
                    className="font-mono text-xs text-center py-1.5 px-2 rounded-lg bg-white/5 text-[#F8FAFC] select-all"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void copyValue('recovery', recoveryCodes.join('\n'))}
                className="btn-secondary w-full justify-center text-xs py-2.5"
              >
                {copiedKey === 'recovery' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'recovery' ? 'Recovery Codes Copied' : 'Copy All Recovery Codes'}
              </button>

              <button
                type="button"
                onClick={() => navigate(targetRoute, { replace: true })}
                className="btn-primary w-full justify-center py-3"
              >
                Continue to Admin Console
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between text-[11px] text-[#94A3B8]">
            <span>Audit-logged MFA session</span>
            <span>Supabase Auth + MFA</span>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-[#94A3B8]">
          Looking for the Studio Dashboard?{' '}
          <Link to="/login" className="text-[#F59E0B] hover:underline font-medium">
            Studio Owner Sign In →
          </Link>
        </p>
      </div>
    </div>
  );
};
