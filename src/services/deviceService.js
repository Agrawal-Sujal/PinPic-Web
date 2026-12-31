import { deviceApi } from '../api/deviceApi';
import { getSyncMetadata, setSyncMetadata } from '../db/appDatabase';

const DEVICE_ID_KEY = 'pinpic_device_id';
const isFallbackDeviceId = (id) => typeof id === 'string' && id.startsWith('web-');

export const deviceService = {
  getOrRegisterDeviceId: async (userId = null) => {
    // 1. Check local storage / DB cache (only short-circuit for a backend-registered ID)
    let cachedId = await getSyncMetadata('deviceId');
    if (!cachedId) {
      cachedId = localStorage.getItem(DEVICE_ID_KEY);
    }
    if (cachedId && !isFallbackDeviceId(cachedId)) {
      return cachedId;
    }

    // 2. Build human-readable browser / device descriptor
    const browserInfo = (() => {
      const ua = navigator.userAgent;
      if (ua.includes('Chrome')) return 'Chrome Web';
      if (ua.includes('Firefox')) return 'Firefox Web';
      if (ua.includes('Safari')) return 'Safari Web';
      if (ua.includes('Edge')) return 'Edge Web';
      return 'Web Browser';
    })();
    const platform = navigator.platform || 'Desktop';
    const deviceName = `${browserInfo} (${platform})`.slice(0, 60);

    try {
      const res = await deviceApi.registerDevice({
        device: deviceName,
        userId: userId || undefined,
      });

      const newDeviceId = res?.deviceId != null ? res.deviceId : null;
      if (newDeviceId != null) {
        const normalizedId = Number.isInteger(Number(newDeviceId)) && String(newDeviceId).trim() !== ''
          ? Number(newDeviceId)
          : newDeviceId;
        await setSyncMetadata('deviceId', normalizedId);
        localStorage.setItem(DEVICE_ID_KEY, normalizedId);
        return normalizedId;
      }
    } catch (err) {
      console.warn('Failed to register device with backend:', err);
    }

    // Fallback: reuse existing temporary UUID if backend fails, so sync queue can still operate
    // and we retry backend registration on the next call.
    let fallbackId = cachedId || localStorage.getItem(DEVICE_ID_KEY);
    if (!fallbackId) {
      fallbackId = `web-${crypto.randomUUID()}`;
      localStorage.setItem(DEVICE_ID_KEY, fallbackId);
      await setSyncMetadata('deviceId', fallbackId);
    }
    return fallbackId;
  },

  getCurrentDeviceId: () => {
    return localStorage.getItem(DEVICE_ID_KEY) || null;
  },
};

export default deviceService;
