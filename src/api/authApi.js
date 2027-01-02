import api from './client';

export const authApi = {
  login: async (credentials) => {
    // credentials: { email, password }
    const response = await api.post('/auth/login', credentials);
    return response.data;
  },

  register: async (userData) => {
    // userData: { name, email, password }
    const response = await api.post('/auth/register', userData);
    return response.data;
  },

  googleSignIn: async (idToken) => {
    // { idTokenString }
    const response = await api.post('/auth/google', { idTokenString: idToken });
    return response.data;
  },

  verifyEmail: async (email, code) => {
    const response = await api.post('/auth/verify-email', { email, code });
    return response.data;
  },

  resendVerification: async (email) => {
    const response = await api.post('/auth/resend-verification', { email });
    return response.data;
  },

  forgotPassword: async (email) => {
    const response = await api.post('/auth/forgot-password', { email });
    return response.data;
  },

  resetPassword: async (email, code, newPassword) => {
    const response = await api.post('/auth/reset-password', { email, code, newPassword });
    return response.data;
  },

  setUsername: async (username) => {
    const response = await api.patch('/users/username', { username });
    return response.data;
  },
};
