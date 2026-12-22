import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, UserPlus, UserCheck, Loader2, Users } from 'lucide-react';
import { userApi } from '../../api/userApi';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export const FollowListModal = ({
  isOpen,
  onClose,
  userId,
  username,
  initialTab = 'followers',
  onCountsChange,
}) => {
  const { user: currentUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [followers, setFollowers] = useState([]);
  const [followings, setFollowings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [pendingIds, setPendingIds] = useState(() => new Set());

  const currentUserId = currentUser?.id ?? currentUser?.userId;

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  const fetchList = useCallback(async (tab) => {
    if (!userId) return;
    try {
      setLoading(true);
      setError(null);
      if (tab === 'followers') {
        const data = await userApi.getFollowers(userId);
        setFollowers(data || []);
      } else {
        const data = await userApi.getFollowings(userId);
        setFollowings(data || []);
      }
    } catch (err) {
      console.error(`Failed to fetch ${tab}:`, err);
      setError(`Could not load ${tab}.`);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!isOpen || !userId) return;
    fetchList(activeTab);
  }, [isOpen, userId, activeTab, fetchList]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const list = activeTab === 'followers' ? followers : followings;

  const updateUserInLists = (targetId, updater) => {
    setFollowers(prev => prev.map(u => (String(u.id) === String(targetId) ? updater(u) : u)));
    setFollowings(prev => prev.map(u => (String(u.id) === String(targetId) ? updater(u) : u)));
  };

  const handleToggleFollow = async (e, targetUser) => {
    e.stopPropagation();
    const targetId = targetUser.id;
    if (pendingIds.has(targetId)) return;

    const wasFollowing = Boolean(targetUser.isFollowing);
    setPendingIds(prev => new Set(prev).add(targetId));

    // Optimistic update
    updateUserInLists(targetId, u => ({
      ...u,
      isFollowing: !wasFollowing,
      followerCount: wasFollowing
        ? Math.max(0, (u.followerCount || 0) - 1)
        : (u.followerCount || 0) + 1,
    }));

    try {
      if (wasFollowing) {
        await userApi.unfollowUser(targetId);
        showToast(`Unfollowed @${targetUser.username}`, 'info');
      } else {
        await userApi.followUser(targetId);
        showToast(`Following @${targetUser.username}`, 'success');
      }
      if (onCountsChange) onCountsChange();
    } catch (err) {
      console.error('Follow toggle error:', err);
      // Rollback on failure
      updateUserInLists(targetId, u => ({
        ...u,
        isFollowing: wasFollowing,
        followerCount: targetUser.followerCount,
      }));
      showToast('Action failed', 'error');
    } finally {
      setPendingIds(prev => {
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    }
  };

  const handleUserClick = (targetUser) => {
    onClose();
    if (currentUserId != null && String(targetUser.id) === String(currentUserId)) {
      navigate('/profile');
    } else {
      navigate(`/user/${targetUser.id}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${username ? `@${username} ` : ''}${activeTab}`}
    >
      <div
        className="w-full max-w-md max-h-[80vh] flex flex-col rounded-2xl bg-pinpic-bg-light dark:bg-pinpic-bg-dark border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-2xl overflow-hidden text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark">
          <h2 className="text-base font-bold truncate">
            {username ? `@${username}` : 'Connections'}
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-pinpic-border-light dark:border-pinpic-outline-dark">
          <button
            onClick={() => setActiveTab('followers')}
            className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition-colors border-b-2 ${
              activeTab === 'followers'
                ? 'border-pinpic-coral text-pinpic-coral'
                : 'border-transparent text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:text-pinpic-text-primary-light dark:hover:text-pinpic-text-primary-dark'
            }`}
          >
            Followers
          </button>
          <button
            onClick={() => setActiveTab('following')}
            className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition-colors border-b-2 ${
              activeTab === 'following'
                ? 'border-pinpic-coral text-pinpic-coral'
                : 'border-transparent text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:text-pinpic-text-primary-light dark:hover:text-pinpic-text-primary-dark'
            }`}
          >
            Following
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-3 min-h-[240px]">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="w-7 h-7 animate-spin text-pinpic-coral" />
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-16 text-center gap-3">
              <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                {error}
              </p>
              <button
                onClick={() => fetchList(activeTab)}
                className="px-4 py-2 rounded-xl bg-pinpic-coral text-white text-xs font-bold hover:bg-pinpic-coral/90 transition-colors"
              >
                Retry
              </button>
            </div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center gap-2 text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
              <Users className="w-9 h-9 opacity-40" />
              <p className="text-xs font-medium">
                {activeTab === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {list.map((targetUser) => {
                const isSelf =
                  currentUserId != null && String(targetUser.id) === String(currentUserId);
                const isPending = pendingIds.has(targetUser.id);
                return (
                  <div
                    key={targetUser.id}
                    onClick={() => handleUserClick(targetUser)}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-full overflow-hidden bg-pinpic-coral/10 border border-pinpic-coral/20 flex-shrink-0 flex items-center justify-center text-pinpic-coral font-bold text-sm">
                        {targetUser.pictureUrl ? (
                          <img
                            src={targetUser.pictureUrl}
                            alt={targetUser.name || targetUser.username}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>
                            {targetUser.name?.charAt(0) || targetUser.username?.charAt(0) || 'U'}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">
                          {targetUser.name || targetUser.username}
                        </p>
                        <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark truncate">
                          @{targetUser.username}
                        </p>
                      </div>
                    </div>

                    {!isSelf && (
                      <button
                        onClick={(e) => handleToggleFollow(e, targetUser)}
                        disabled={isPending}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors flex-shrink-0 disabled:opacity-60 ${
                          targetUser.isFollowing
                            ? 'bg-black/5 dark:bg-white/10 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark hover:bg-black/10 dark:hover:bg-white/15'
                            : 'bg-pinpic-coral text-white hover:bg-pinpic-coral/90'
                        }`}
                      >
                        {targetUser.isFollowing ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Following</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Follow</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default FollowListModal;
