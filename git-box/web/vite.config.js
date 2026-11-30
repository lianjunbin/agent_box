import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 18921,
    proxy: {
      '/api': 'http://127.0.0.1:18920',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
