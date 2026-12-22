import api from './client';

export const locationApi = {
  /**
   * Search locations by name using the backend API.
   * @param {string} query
   * @param {number} limit
   * @param {AbortSignal} [signal]
   * @returns {Promise<Array>}
   */
  searchLocations: async (query, limit = 6, signal) => {
    const trimmed = query?.trim();
    if (!trimmed) return [];

    const response = await api.get('/locations/search', {
      params: { query: trimmed, limit },
      signal,
    });
    return response.data;
  },
};

export default locationApi;
