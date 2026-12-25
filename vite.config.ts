import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://localhost:8080';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  // PHONE=1 (npm run dev:phone) also opens the page to phones on the same Wi-Fi.
  server: { host: process.env.PHONE ? true : undefined, proxy: { '/api': server, '/ws': { target: server, ws: true } } },
});
