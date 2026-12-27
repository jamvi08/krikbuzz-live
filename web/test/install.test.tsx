import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppLinks } from '../src/GetApp.tsx';
import { APK, deviceOf } from '../src/install.ts';

/** Which way to the app a fan is offered, and when the website asks. */

const AGENTS = {
  pixel: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
};

it('knows a phone from a computer, and an iPad from a Mac', () => {
  expect(deviceOf({ userAgent: AGENTS.pixel, maxTouchPoints: 5 })).toBe('android');
  expect(deviceOf({ userAgent: AGENTS.iphone, maxTouchPoints: 5 })).toBe('iphone');
  expect(deviceOf({ userAgent: AGENTS.mac, maxTouchPoints: 5 })).toBe('iphone');
  expect(deviceOf({ userAgent: AGENTS.mac, maxTouchPoints: 0 })).toBe('computer');
});

it('offers each device what it can use, and never a link that is not there yet', () => {
  const link = 'https://testflight.apple.com/join/test';
  const page = (device: 'android' | 'iphone' | 'computer', testflight: string) => renderToStaticMarkup(<AppLinks device={device} testflight={testflight} />);

  expect(page('android', link)).toContain(`href="${APK}"`);
  expect(page('android', link)).not.toContain('testflight');
  expect(page('android', link)).toContain('Add to Home Screen');

  expect(page('iphone', link)).toContain(`href="${link}"`);
  expect(page('iphone', link)).not.toContain(APK);
  expect(page('iphone', '')).not.toContain('Get it for iPhone');
  expect(page('iphone', '')).toMatch(/btn--primary[^>]*>Add to Home Screen/);

  expect(page('computer', link)).toContain(APK);
  expect(page('computer', link)).toContain(link);
  expect(page('computer', link)).not.toContain('Install on this computer'); // this browser did not offer it
});

/** Loads install.ts again, as if the page opened in this browser. */
async function open({ standalone = false, stored = {} as Record<string, string> } = {}) {
  vi.resetModules();
  const page = new EventTarget();
  vi.stubGlobal('window', Object.assign(page, { matchMedia: () => ({ matches: standalone }) }));
  vi.stubGlobal('document', {});
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null, setItem: (key: string, value: string) => void (stored[key] = value) });
  const install = await import('../src/install.ts');
  let now!: ReturnType<typeof install.useInstall>;
  const Probe = () => {
    now = install.useInstall();
    return null;
  };
  const look = () => {
    renderToStaticMarkup(<Probe />);
    return now;
  };
  return { install, page, look, stored };
}

beforeEach(() => vi.stubGlobal('navigator', { userAgent: AGENTS.pixel, maxTouchPoints: 5 }));
afterEach(() => vi.unstubAllGlobals());

it('asks once on the website, and never when opened from its icon', async () => {
  const first = await open();
  expect(first.look().ask).toBe(true);
  first.install.stopAsking();
  expect(first.look().ask).toBe(false);
  expect((await open({ stored: first.stored })).look().ask).toBe(false);
  expect((await open({ standalone: true })).look().ask).toBe(false);
  vi.stubGlobal('navigator', { userAgent: AGENTS.iphone, maxTouchPoints: 5, standalone: true });
  expect((await open()).look().ask).toBe(false);
});

it('uses the question of the browser once, and stops when the page is installed', async () => {
  const { page, look } = await open();
  expect(look().prompt).toBeNull();
  const ask = vi.fn(async () => {});
  const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: ask });
  page.dispatchEvent(offer);
  expect(offer.defaultPrevented).toBe(true);
  look().prompt!();
  expect(ask).toHaveBeenCalledOnce();
  expect(look()).toEqual({ ask: true, prompt: null });
  page.dispatchEvent(new Event('appinstalled'));
  expect(look().ask).toBe(false);
});
