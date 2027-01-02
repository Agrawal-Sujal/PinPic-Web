import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import LogoHeader from '../../components/common/LogoHeader';
import GoogleAuthButton from '../../components/auth/GoogleAuthButton';

export const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);

  const { login, googleSignIn } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const handleAuthSuccess = (res) => {
    showToast('Welcome back!', 'success');
    if (!res?.username) {
      navigate('/setup-username');
    } else {
      navigate('/map');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) {
      showToast('Please enter your email and password', 'error');
      return;
    }

    try {
      setSubmitting(true);
      setNeedsVerification(false);
      const res = await login(email, password);
      handleAuthSuccess(res);
    } catch (err) {
      const status = err.response?.status;
      const data = err.response?.data;
      const errMsg = data?.error || data?.message || (typeof data === 'string' ? data : null) || 'Invalid email or password';
      if (status === 403 && errMsg.toLowerCase().includes('verify')) {
        setNeedsVerification(true);
      }
      showToast(errMsg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleCredential = async (idToken) => {
    try {
      setSubmitting(true);
      const res = await googleSignIn(idToken);
      handleAuthSuccess(res);
    } catch (err) {
      const data = err.response?.data;
      const errMsg = data?.error || data?.message || 'Google sign-in failed';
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
            Pin your moments. Share your world.
          </p>
        </div>

        <div className="mb-6">
          <h1 className="text-2xl font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
            Welcome Back!
          </h1>
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1">
            Sign in to continue exploring your map memories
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
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (needsVerification) setNeedsVerification(false);
                }}
                placeholder="name@example.com"
                required
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/50 focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all text-sm"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                Password
              </label>
              <Link
                to={email ? `/forgot-password?email=${encodeURIComponent(email)}` : '/forgot-password'}
                className="text-xs font-semibold text-pinpic-coral dark:text-pinpic-coral-dark hover:underline"
              >
                Forgot Password?
              </Link>
            </div>
            <div className="relative flex items-center">
              <Lock className="absolute left-3.5 w-5 h-5 text-pinpic-text-secondary-light/60 dark:text-pinpic-text-secondary-dark/60 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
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

          {needsVerification && (
            <div className="rounded-2xl border border-pinpic-coral/30 bg-pinpic-coral/10 px-4 py-3 text-xs text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark flex items-center justify-between gap-3">
              <span>Your email is not verified yet.</span>
              <Link
                to={`/verify-email?email=${encodeURIComponent(email.trim())}`}
                className="font-bold text-pinpic-coral dark:text-pinpic-coral-dark hover:underline whitespace-nowrap"
              >
                Verify now
              </Link>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 py-3.5 px-4 rounded-2xl bg-pinpic-coral hover:bg-pinpic-coral/90 text-white font-semibold text-sm shadow-md shadow-pinpic-coral/25 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="my-6 flex items-center gap-3">
          <div className="flex-1 h-px bg-pinpic-border-light dark:bg-pinpic-outline-dark" />
          <span className="text-xs font-medium uppercase tracking-wider text-pinpic-text-secondary-light/70 dark:text-pinpic-text-secondary-dark/70">
            or
          </span>
          <div className="flex-1 h-px bg-pinpic-border-light dark:bg-pinpic-outline-dark" />
        </div>

        <GoogleAuthButton
          text="signin_with"
          disabled={submitting}
          onCredential={handleGoogleCredential}
          onError={(msg) => showToast(msg, 'error')}
        />

        <div className="mt-8 text-center">
          <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
            Don't have an account?{' '}
            <Link
              to="/signup"
              className="font-bold text-pinpic-coral dark:text-pinpic-coral-dark hover:underline ml-1"
            >
              Sign Up
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
