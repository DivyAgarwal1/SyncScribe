import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:1234',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://localhost:1234',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'node',
  },
});
