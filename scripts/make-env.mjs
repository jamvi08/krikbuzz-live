// Writes the private settings this computer needs into .env, with new random secrets.
// Anything already in the file is left alone. .env is never committed.
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';

const settings = {
  JWT_SECRET: randomBytes(32).toString('hex'),
  VAPID_PRIVATE_KEY: randomBytes(32).toString('base64url'), // proves that a wicket alert comes from us
  ADMIN_EMAIL: 'admin@krikbuzz.test',
  ADMIN_PASSWORD: randomBytes(12).toString('hex'),
};

const before = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const missing = Object.entries(settings).filter(([name]) => !new RegExp(`^${name}=`, 'm').test(before));
if (missing.length) {
  const gap = before && !before.endsWith('\n') ? '\n' : '';
  appendFileSync('.env', gap + missing.map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
  chmodSync('.env', 0o600); // only you can read it
  console.log(`Added ${missing.map(([name]) => name).join(', ')} to .env`);
}
