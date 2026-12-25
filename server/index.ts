import { existsSync } from 'node:fs';
import { createApp } from './app.ts';
import { openDb } from './db.ts';

if (existsSync('.env')) process.loadEnvFile('.env');

const db = await openDb({ url: process.env.DATABASE_URL || undefined, dataDir: '.data/pg' });
const app = await createApp({
  db,
  // Under the required 3s so a slow commit never pushes a ball past the limit.
  ballIntervalMs: Number(process.env.BALL_INTERVAL_MS ?? 2500),
  webDir: 'dist/web',
});
console.log(`Krikbuzz Live on ${await app.listen(Number(process.env.PORT ?? 3000))}`);

let closing = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    app.close().then(() => db.close()).then(
      () => process.exit(0),
      (err) => {
        console.error('shutdown failed:', err);
        process.exit(1);
      },
    );
  });
}
