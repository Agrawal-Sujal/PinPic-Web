import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Moon, Sun, Monitor, LogOut, Trash2, Info } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';

export const SettingsPage = () => {
  const { user, logout, deleteAccount } = useAuth();
  const { themeMode, setThemeMode } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const handleLogout = async () => {
    if (isLoggingOut || isDeleting) return;
    if (window.confirm('Are you sure you want to log out of PinPic?')) {
      try {
        setIsLoggingOut(true);
        await logout();
        showToast('Logged out successfully', 'info');
        navigate('/login', { replace: true });
      } catch (err) {
        console.error('Logout error:', err);
        showToast('Logged out', 'info');
        navigate('/login', { replace: true });
      } finally {
        setIsLoggingOut(false);
      }
    }
  };

  const handleDeleteAccount = async () => {
    if (isDeleting) return;
    setDeleteError('');
    try {
      setIsDeleting(true);
      await deleteAccount();
      showToast('Your account has been deleted', 'info');
      navigate('/login', { replace: true });
    } catch (err) {
      console.error('Delete account error:', err);
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        'Failed to delete account. Please try again.';
      setDeleteError(message);
      showToast(message, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const themeOptions = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  return (
    <div className="min-h-screen bg-pinpic-bg-light dark:bg-pinpic-bg-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark pb-28 pt-4 px-4 sm:px-6 max-w-xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3 py-3 border-b border-pinpic-border-light dark:border-pinpic-outline-dark mb-6">
        <button
          onClick={() => navigate('/profile')}
          className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/5"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-xl font-bold tracking-tight">Settings</h1>
      </div>

      <div className="space-y-6">
        {/* Theme / Appearance Section */}
        <div className="bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark p-5 rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-3">
            Appearance
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const isSelected = themeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => setThemeMode(opt.id)}
                  className={`flex flex-col items-center gap-2 py-3 px-2 rounded-2xl border text-xs font-semibold transition-all ${
                    isSelected
                      ? 'bg-pinpic-coral text-white border-pinpic-coral shadow-sm'
                      : 'bg-white dark:bg-pinpic-surface-dark border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light hover:border-pinpic-coral/50'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Account Info */}
        <div className="bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark p-5 rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-sm space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-2">
            Account Details
          </h3>
          <div className="flex items-center justify-between text-xs py-1.5 border-b border-pinpic-border-light/60 dark:border-pinpic-outline-dark/60">
            <span className="text-pinpic-text-secondary-light font-medium">Username</span>
            <span className="font-semibold">@{user?.username || '—'}</span>
          </div>
          <div className="flex items-center justify-between text-xs py-1.5">
            <span className="text-pinpic-text-secondary-light font-medium">Email</span>
            <span className="font-semibold">{user?.email || '—'}</span>
          </div>
        </div>

        {/* About PinPic */}
        <div className="bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark p-5 rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-full bg-pinpic-coral/10 text-pinpic-coral">
              <Info className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold">PinPic Web</h4>
              <p className="text-xs text-pinpic-text-secondary-light">Version 1.0.0 • Connected to PinPic API</p>
            </div>
          </div>
        </div>

        {/* Logout CTA */}
        <button
          onClick={handleLogout}
          disabled={isLoggingOut || isDeleting}
          className="w-full py-3.5 px-4 rounded-2xl bg-red-500/10 hover:bg-red-500/20 disabled:opacity-50 text-red-500 border border-red-500/20 font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:cursor-not-allowed"
        >
          <LogOut className="w-4 h-4" />
          <span>{isLoggingOut ? 'Logging Out...' : 'Log Out'}</span>
        </button>

        {/* Danger Zone: Delete Account */}
        <div className="bg-red-500/5 dark:bg-red-500/10 p-5 rounded-3xl border border-red-500/20 space-y-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-red-500">
              Danger Zone
            </h3>
            <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1">
              Permanently delete your account, profile, photos, and clusters. This action cannot be undone.
            </p>
          </div>
          <button
            onClick={() => {
              setDeleteError('');
              setShowDeleteModal(true);
            }}
            disabled={isLoggingOut || isDeleting}
            className="w-full py-3 px-4 rounded-2xl bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:cursor-not-allowed"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete Account</span>
          </button>
        </div>
      </div>

      {/* Delete Account Confirmation Modal */}
      {showDeleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div className="w-full max-w-sm rounded-3xl bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-full bg-red-500/10 text-red-500">
                <Trash2 className="w-5 h-5" />
              </div>
              <h2 id="delete-account-title" className="text-lg font-bold">
                Delete Account?
              </h2>
            </div>
            <p className="text-sm text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark leading-relaxed">
              This will permanently delete your PinPic account, including all your uploaded photos, clusters, followers, and profile data. This action cannot be undone.
            </p>
            {deleteError && (
              <p className="text-xs font-medium text-red-500 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                {deleteError}
              </p>
            )}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!isDeleting) {
                    setShowDeleteModal(false);
                    setDeleteError('');
                  }
                }}
                disabled={isDeleting}
                className="flex-1 py-2.5 px-4 rounded-xl border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={isDeleting}
                className="flex-1 py-2.5 px-4 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-bold disabled:opacity-50 transition-colors"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;

