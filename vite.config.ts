import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __KR_EMBED_DEMO_SEED__: JSON.stringify(true),
  },
  resolve: {
    dedupe: ['three'],
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'graph-3d': ['three', '3d-force-graph'],
        },
      },
    },
    chunkSizeWarningLimit: 1800,
  },
});
