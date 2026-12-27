import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const server = 'http://localhost:8080';

/** Serves web/sw.js with a list of the app's files on top, which it stores on the phone. */
function serviceWorker(): Plugin {
  const withFiles = (files: string[], version: string) =>
    `const FILES = ${JSON.stringify(files)};\nconst VERSION = '${version}';\n${readFileSync('web/sw.js', 'utf8')}`;
  return {
    name: 'service-worker',
    configureServer({ middlewares }) {
      // While we are developing nothing is stored, or we would keep seeing old code.
      middlewares.use('/sw.js', (_, res) => void res.setHeader('Content-Type', 'text/javascript').end(withFiles([], 'dev')));
    },
    writeBundle({ dir }) {
      const files = readdirSync(dir!, { recursive: true, encoding: 'utf8' })
        // The commentators are too much for a phone to store: it fetches what it plays. And only
        // the people who run the matches need the admin portal.
        .filter((file) => file !== 'sw.js' && !file.startsWith('voice/') && !file.startsWith('assets/Admin-') && !file.endsWith('.woff') && statSync(join(dir!, file)).isFile()) // every browser that gets here reads woff2
        .sort();
      const hash = createHash('sha256').update(readFileSync('web/sw.js'));
      for (const file of files) hash.update(file).update(readFileSync(join(dir!, file)));
      const paths = files.map((file) => (file === 'index.html' ? '/' : `/${file}`));
      writeFileSync(join(dir!, 'sw.js'), withFiles(paths, hash.digest('hex').slice(0, 12)));
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [react(), serviceWorker()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  // PHONE=1 (npm run dev:phone) also opens the page to phones on the same Wi-Fi.
  server: { host: process.env.PHONE ? true : undefined, proxy: { '/api': server, '/ws': { target: server, ws: true } } },
});
