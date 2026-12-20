import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Defaults to the debug gateway (8081) so local dev never hits production (8080).
  // Override with VITE_API_PROXY_TARGET (e.g. http://localhost:8082 for local Spring Boot).
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8081';

  return {
    plugins: [react()],
    server: {
      port: Number(env.VITE_DEV_PORT) || 3001,
      allowedHosts: true,
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    preview: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom', 'axios'],
            leaflet: ['leaflet', 'react-leaflet'],
            icons: ['lucide-react'],
          },
        },
      },
    },
  };
});

