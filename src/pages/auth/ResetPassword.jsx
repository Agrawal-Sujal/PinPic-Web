import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail, Lock, Eye, EyeOff, ShieldCheck, ArrowLeft, RefreshCw } from 'lucide-react';
import { authApi } from '../../api/authApi';
import { useToast } from '../../context/ToastContext';
import LogoHeader from '../../components/common/LogoHeader';

export const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const initialEmail = searchParams.get('email') || location.state?.email || '';
  const initialCode = searchParams.get('code') || '';

  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState(initialCode);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim()) {
      showToast('Please enter your email address', 'error');
      return;
    }
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      showToast('Please enter the 6-digit reset code', 'error');
      return;
    }
    if (newPassword.length < 8) {
      showToast('Password must be at least 8 characters', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Passwords do not match', 'error');
      return;
    }

    try {
      setSubmitting(true);
      const res = await authApi.resetPassword(email.trim(), cleanCode, newPassword);
      showToast(res?.message || 'Password reset successfully! Please sign in.', 'success');
      navigate('/login', { replace: true });
    } catch (err) {
      const data = err.response?.data;
      const errMsg = data?.error || data?.message || 'Invalid or expired reset code';
      showToast(errMsg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!email.trim()) {
      showToast('Please enter your email address first', 'error');
      return;
    }
    try {
      setResending(true);
      const res = await authApi.forgotPassword(email.trim());
      showToast(res?.message || 'If an account exists, a new code has been sent.', 'success');
      setCooldown(60);
    } catch (err) {
      const data = err.response?.data;
      const errMsg = data?.error || data?.message || 'Failed to resend code';
      showToast(errMsg, 'error');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-pinpic-bg-light dark:bg-pinpic-bg-dark relative overflow-hidden">
      <div className="w-full max-w-md bg-pinpic-surface-light dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark rounded-3xl p-8 sm:p-10 shadow-xl backdrop-blur-sm z-10">
        <div className="flex flex-col items-center mb-8">
          <LogoHeader size="lg" className="mb-3" />
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark text-center font-medium">
            Choose a strong new password
          </p>
        </div>

        <div className="mb-6">
          <h1 className="text-2xl font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
            Reset Password
          </h1>
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1">
            Enter the 6-digit code sent to your email and your new password
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              Email
            </label>
            <div className="relative flex items-center">
              <Mail className="absolute left-3.5 w-5 h-5 text-pinpic-text-secondary-light/60 dark:text-pinpic-text-secondary-dark/60 pointer-events-none" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                required
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              Reset Code
            </label>
            <div className="relative flex items-center">
              <ShieldCheck className="absolute left-3.5 w-5 h-5 text-pinpic-text-secondary-light/60 dark:text-pinpic-text-secondary-dark/60 pointer-events-none" />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                required
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all text-sm tracking-[0.25em] font-semibold"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              New Password
            </label>
            <div className="relative flex items-center">
              <Lock className="absolute left-3.5 w-5 h-5 text-pinpic-text-secondary-light/60 dark:text-pinpic-text-secondary-dark/60 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                className="w-full pl-11 pr-11 py-3 rounded-2xl bg-white dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 p-1 text-pinpic-text-secondary-light/70 dark:text-pinpic-text-secondary-dark/70 hover:text-pinpic-text-primary-light"
              >
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              Confirm Password
            </label>
            <div className="relative flex items-center">
              <Lock className="absolute left-3.5 w-5 h-5 text-pinpic-text-secondary-light/60 dark:text-pinpic-text-secondary-dark/60 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                required
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 py-3.5 px-4 rounded-2xl bg-pinpic-coral hover:bg-pinpic-coral/90 text-white font-semibold text-sm shadow-md shadow-pinpic-coral/25 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {submitting ? 'Resetting Password...' : 'Reset Password'}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={handleResend}
            disabled={resending || cooldown > 0}
            className="inline-flex items-center gap-1.5 font-semibold text-pinpic-coral dark:text-pinpic-coral-dark hover:underline disabled:opacity-50 disabled:no-underline"
          >
            <RefreshCw className={`w-4 h-4 ${resending ? 'animate-spin' : ''}`} />
            {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
          </button>

          <Link
            to="/login"
            className="inline-flex items-center gap-1 text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:text-pinpic-text-primary-light dark:hover:text-pinpic-text-primary-dark"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;
