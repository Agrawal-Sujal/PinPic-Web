import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Mail, ArrowLeft } from 'lucide-react';
import { authApi } from '../../api/authApi';
import { useToast } from '../../context/ToastContext';
import LogoHeader from '../../components/common/LogoHeader';

export const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { showToast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim()) {
      showToast('Please enter your email address', 'error');
      return;
    }

    try {
      setSubmitting(true);
      const res = await authApi.forgotPassword(email.trim());
      showToast(
        res?.message || 'If an account exists for that email, a reset code has been sent.',
        'success'
      );
      navigate(`/reset-password?email=${encodeURIComponent(email.trim())}`, {
        state: { email: email.trim() },
      });
    } catch (err) {
      const data = err.response?.data;
      const errMsg = data?.error || data?.message || 'Failed to send reset code';
      showToast(errMsg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-pinpic-bg-light dark:bg-pinpic-bg-dark relative overflow-hidden">
      <div className="w-full max-w-md bg-pinpic-surface-light dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark rounded-3xl p-8 sm:p-10 shadow-xl backdrop-blur-sm z-10">
        <div className="flex flex-col items-center mb-8">
          <LogoHeader size="lg" className="mb-3" />
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark text-center font-medium">
            We'll help you get back into your account
          </p>
        </div>

        <div className="mb-6">
          <h1 className="text-2xl font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
            Forgot Password?
          </h1>
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1">
            Enter your email and we'll send you a 6-digit reset code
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

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 py-3.5 px-4 rounded-2xl bg-pinpic-coral hover:bg-pinpic-coral/90 text-white font-semibold text-sm shadow-md shadow-pinpic-coral/25 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {submitting ? 'Sending Code...' : 'Send Reset Code'}
          </button>
        </form>

        <div className="mt-8 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:text-pinpic-text-primary-light dark:hover:text-pinpic-text-primary-dark"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
