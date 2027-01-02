import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { authApi } from '../api/authApi';
import { userApi } from '../api/userApi';
import { clearLocalDatabase } from '../db/appDatabase';
import syncScheduler from '../sync/syncScheduler';
import deviceService from '../services/deviceService';
import { notifyRepositoryChanged, clearBlobUrlCache } from '../data/localPhotoRepository';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(() => localStorage.getItem('pinpic_jwt_token') || null);
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('pinpic_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState(true);
  const initializedTokenRef = useRef(null);

  const refreshProfile = useCallback(async () => {
    if (!token) return null;
    try {
      const profile = await userApi.getProfile();
      const resolvedUserId = profile?.id || profile?.userId;
      setUser(prev => {
        const updated = {
          ...prev,
          ...profile,
          userId: resolvedUserId || prev?.userId,
        };
        localStorage.setItem('pinpic_user', JSON.stringify(updated));
        return updated;
      });
      return profile;
    } catch (err) {
      console.error('Failed to refresh profile:', err);
      return null;
    }
  }, [token]);

  useEffect(() => {
    const initAuth = async () => {
      if (token) {
        if (initializedTokenRef.current === token) {
          setLoading(false);
          return;
        }
        initializedTokenRef.current = token;

        const profile = await refreshProfile();
        const currentUserId =
          profile?.id || profile?.userId || user?.userId || user?.id;
        if (currentUserId) {
          deviceService.getOrRegisterDeviceId(currentUserId).catch(() => {});
          syncScheduler.startPeriodicSync(currentUserId);
        } else {
          console.warn('Skipping sync startup until user profile resolves a valid userId.');
        }
      } else {
        initializedTokenRef.current = null;
      }
      setLoading(false);
    };
    initAuth();
  }, [token, refreshProfile]);

  const applyAuthData = useCallback((data, fallbackEmail) => {
    if (data?.jwt) {
      localStorage.setItem('pinpic_jwt_token', data.jwt);
      const initialUser = {
        userId: data.userId,
        email: data.emailId || fallbackEmail,
        username: data.username,
        pictureUrl: data.profileUrl,
      };
      localStorage.setItem('pinpic_user', JSON.stringify(initialUser));
      setUser(initialUser);
      // Triggers useEffect([token]) once to fetch full profile, register device, and start sync.
      setToken(data.jwt);
    }
    return data;
  }, []);

  const login = async (email, password) => {
    const data = await authApi.login({ email, password });
    return applyAuthData(data, email);
  };

  const googleSignIn = async (idToken) => {
    const data = await authApi.googleSignIn(idToken);
    return applyAuthData(data);
  };

  const verifyEmail = async (email, code) => {
    const data = await authApi.verifyEmail(email, code);
    return applyAuthData(data, email);
  };

  const register = async (name, email, password) => {
    return await authApi.register({ name, email, password });
  };

  const setUsername = async (newUsername) => {
    await authApi.setUsername(newUsername);
    setUser(prev => {
      const updated = { ...prev, username: newUsername };
      localStorage.setItem('pinpic_user', JSON.stringify(updated));
      return updated;
    });
  };

  const completeOnboarding = () => {
    localStorage.setItem('pinpic_onboarded', 'true');
    setHasCompletedOnboarding(true);
  };

  const logout = async () => {
    // 1. Stop background sync and cancel running sync operations
    syncScheduler.stopPeriodicSync();

    // 2. Clear all tables in local IndexedDB database and revoke cached blob URLs
    await clearLocalDatabase();
    clearBlobUrlCache();

    // 3. Clear Cache API if supported by the browser
    if (typeof window !== 'undefined' && 'caches' in window) {
      try {
        const cacheKeys = await window.caches.keys();
        await Promise.all(cacheKeys.map((k) => window.caches.delete(k)));
      } catch (err) {
        console.warn('Failed to clear Cache API storage:', err);
      }
    }

    // 4. Clear all browser storage (localStorage, sessionStorage)
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch (err) {
      console.warn('Failed to clear browser storage:', err);
    }

    // 5. Reset auth state
    setToken(null);
    setUser(null);
    setHasCompletedOnboarding(true);

    // 6. Notify repository listeners that local data has been wiped
    notifyRepositoryChanged();
  };

  const deleteAccount = async () => {
    await userApi.deleteAccount();
    await logout();
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        loading,
        hasCompletedOnboarding,
        login,
        googleSignIn,
        verifyEmail,
        register,
        setUsername,
        completeOnboarding,
        logout,
        deleteAccount,
        refreshProfile,
        isAuthenticated: !!token,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};

