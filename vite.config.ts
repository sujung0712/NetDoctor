/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) {
            return undefined;
          }
          if (
            id.includes('/recharts/') ||
            id.includes('\\recharts\\') ||
            id.includes('/d3-') ||
            id.includes('\\d3-') ||
            id.includes('/victory-vendor/') ||
            id.includes('\\victory-vendor\\') ||
            id.includes('/lodash/') ||
            id.includes('\\lodash\\')
          ) {
            return 'vendor-charts';
          }
          if (
            id.includes('/react/') ||
            id.includes('\\react\\') ||
            id.includes('/react-dom/') ||
            id.includes('\\react-dom\\') ||
            id.includes('/scheduler/') ||
            id.includes('\\scheduler\\')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/lucide-react/') || id.includes('\\lucide-react\\')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    css: false,
  },
});
