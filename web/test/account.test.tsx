import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

/** What is on the account page, and for whom. */

async function page(role: 'fan' | 'moderator' | 'admin' | null, mode: 'account' | 'signup' = 'account') {
  const session = role && { token: 'x', user: { id: '1', email: 'meera@example.com', name: 'Meera', role } };
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(session) });
  vi.resetModules();
  const { AccountScreen } = await import('../src/AccountScreen.tsx');
  const html = renderToStaticMarkup(
    <AccountScreen mode={mode} onSignedIn={() => {}} onConfirmed={() => {}} codeSent={false} onSignedOut={() => {}} settings={<p>choices</p>} />,
  );
  return ['choices', 'Sign out', 'Admin portal', 'Your matches', 'Show password'].filter((text) => html.includes(text));
}

it('has the settings with and without an account, but not on the way to one', async () => {
  expect(await page('fan')).toEqual(['choices', 'Sign out']);
  expect(await page('admin')).toEqual(['choices', 'Sign out', 'Admin portal']);
  expect(await page('moderator')).toEqual(['choices', 'Sign out', 'Your matches']);
  expect(await page(null)).toEqual(['choices', 'Show password']);
  expect(await page(null, 'signup')).toEqual(['Show password']);
});
