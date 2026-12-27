// node --test scripts/*.test.mjs
// app-store-submit.mjs against a fake App Store Connect that keeps the rules the real one does:
// one unsent version at a time, no new version while one is with Apple, a version in one review
// submission only, no submission sent empty or before its version is ready for review (which it
// becomes a little after it's added), unprocessed builds listed only when asked for, and a
// submission's items saying what they are only when included.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { connect, submit, token } from './app-store-submit.mjs';

const { privateKey: KEY, publicKey: PUBLIC } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PEM = KEY.export({ type: 'pkcs8', format: 'pem' });
const BUILD = { id: 'build-new', version: '29420000', preRelease: '0.2.11', processingState: 'VALID' };
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'READY_FOR_REVIEW', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'];
const WITH_APPLE = ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE'];

function fakeAppStore({ builds = [BUILD], groups = [], versions = [], submissions = [], betaLocalizations = [], versionLocalizations, readyAfter = 2 } = {}) {
  const s = {
    app: { id: 'app-1', type: 'apps', attributes: { name: 'Krikbuzz Live', bundleId: 'live.hyperfluid.krikbuzz', primaryLocale: 'en-US' } },
    builds: builds.map((b) => ({ external: 'READY_FOR_BETA_SUBMISSION', ...b })),
    groups,
    groupBuilds: {},
    betaLocalizations,
    betaReviews: [],
    versions,
    // Apple copies the last version's localizations into a new one.
    versionLocalizations: versionLocalizations ?? versions.map((v) => ({ id: `loc-${v.id}`, version: v.id, locale: 'en-US' })),
    submissions,
  };
  const calls = [];
  // Answers to send once, before the fake's own: { method, path, status, body }.
  const failures = [];
  let seq = 0;
  const id = (prefix) => `${prefix}-${++seq}`;
  const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const refuse = (status, title, detail) => reply(status, { errors: [{ status: String(status), title, detail }] });
  const versionJson = (v) => ({
    id: v.id,
    type: 'appStoreVersions',
    attributes: { versionString: v.versionString, appVersionState: v.state, releaseType: v.releaseType ?? 'MANUAL' },
  });
  const submissionJson = (x) => ({ id: x.id, type: 'reviewSubmissions', attributes: { state: x.state, platform: 'IOS' } });
  const version = (vid) => s.versions.find((v) => v.id === vid);

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const path = u.pathname;
    const p = Object.fromEntries(u.searchParams);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, params: p, body, auth: init.headers?.authorization });
    const failure = failures.findIndex((f) => f.method === method && f.path === path);
    if (failure >= 0) {
      const f = failures.splice(failure, 1)[0];
      return reply(f.status, f.body);
    }
    const a = body?.data?.attributes ?? {};
    let m;

    if (method === 'GET' && path === '/v1/apps') {
      return reply(200, { data: p['filter[bundleId]'] === s.app.attributes.bundleId ? [s.app] : [] });
    }
    if (method === 'GET' && path === '/v1/builds') {
      const states = p['filter[processingState]']?.split(',') ?? ['VALID'];
      const found = s.builds.filter(
        (b) => b.version === p['filter[version]'] && b.preRelease === p['filter[preReleaseVersion.version]'] && states.includes(b.processingState),
      );
      return reply(200, {
        data: found.map((b) => ({
          id: b.id,
          type: 'builds',
          attributes: { version: b.version, processingState: b.processingState, buildAudienceType: b.audience ?? 'APP_STORE_ELIGIBLE' },
        })),
      });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/builds\/([^/]+)\/betaBuildLocalizations$/))) {
      const mine = s.betaLocalizations.filter((l) => l.build === m[1]);
      return reply(200, { data: mine.map((l) => ({ id: l.id, type: 'betaBuildLocalizations', attributes: { locale: l.locale, whatsNew: l.whatsNew } })) });
    }
    if (method === 'PATCH' && (m = path.match(/^\/v1\/betaBuildLocalizations\/([^/]+)$/))) {
      s.betaLocalizations.find((l) => l.id === m[1]).whatsNew = a.whatsNew;
      return reply(200, { data: body.data });
    }
    if (method === 'POST' && path === '/v1/betaBuildLocalizations') {
      const made = { id: id('beta-loc'), build: body.data.relationships.build.data.id, locale: a.locale, whatsNew: a.whatsNew };
      s.betaLocalizations.push(made);
      return reply(201, { data: { id: made.id, type: 'betaBuildLocalizations', attributes: a } });
    }
    if (method === 'GET' && path === '/v1/betaGroups') {
      return reply(200, {
        data: s.groups.map((g) => ({
          id: g.id,
          type: 'betaGroups',
          attributes: { name: g.name, isInternalGroup: g.internal, hasAccessToAllBuilds: g.all ?? false },
        })),
      });
    }
    if (method === 'POST' && (m = path.match(/^\/v1\/betaGroups\/([^/]+)\/relationships\/builds$/))) {
      (s.groupBuilds[m[1]] ??= []).push(...body.data.map((d) => d.id));
      return reply(204);
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/builds\/([^/]+)\/buildBetaDetail$/))) {
      const b = s.builds.find((x) => x.id === m[1]);
      const state = Array.isArray(b.external) ? (b.external.length > 1 ? b.external.shift() : b.external[0]) : b.external;
      return reply(200, { data: { id: b.id, type: 'buildBetaDetails', attributes: { externalBuildState: state } } });
    }
    if (method === 'POST' && path === '/v1/betaAppReviewSubmissions') {
      s.betaReviews.push(body.data.relationships.build.data.id);
      return reply(201, { data: { id: id('beta-review'), type: 'betaAppReviewSubmissions' } });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/apps\/([^/]+)\/appStoreVersions$/))) {
      return reply(200, { data: s.versions.filter((v) => p['filter[platform]'] === 'IOS').map(versionJson) });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/appStoreVersions\/([^/]+)$/))) {
      const v = version(m[1]);
      if (v.readyIn !== undefined && --v.readyIn <= 0) {
        v.state = 'READY_FOR_REVIEW';
        delete v.readyIn;
      }
      return reply(200, { data: versionJson(v) });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/appStoreVersions\/([^/]+)\/build$/))) {
      const v = version(m[1]);
      return reply(200, { data: v.build ? { id: v.build, type: 'builds' } : null });
    }
    if (method === 'PATCH' && (m = path.match(/^\/v1\/appStoreVersions\/([^/]+)\/relationships\/build$/))) {
      version(m[1]).build = body.data.id;
      return reply(204);
    }
    if (method === 'PATCH' && (m = path.match(/^\/v1\/appStoreVersions\/([^/]+)$/))) {
      const v = version(m[1]);
      if (!EDITABLE.includes(v.state)) return refuse(409, 'The version is not editable', v.state);
      if (a.versionString) v.versionString = a.versionString;
      if (a.releaseType) v.releaseType = a.releaseType;
      return reply(200, { data: versionJson(v) });
    }
    if (method === 'POST' && path === '/v1/appStoreVersions') {
      if (s.versions.some((v) => EDITABLE.includes(v.state) || WITH_APPLE.includes(v.state))) {
        return refuse(409, 'You cannot create a new version of the App in the current state.');
      }
      const v = { id: id('version'), versionString: a.versionString, state: 'PREPARE_FOR_SUBMISSION', releaseType: a.releaseType, platform: a.platform };
      s.versions.push(v);
      s.versionLocalizations.push({ id: id('loc'), version: v.id, locale: 'en-US' }, { id: id('loc'), version: v.id, locale: 'hi' });
      return reply(201, { data: versionJson(v) });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/appStoreVersions\/([^/]+)\/appStoreVersionLocalizations$/))) {
      const mine = s.versionLocalizations.filter((l) => l.version === m[1]);
      return reply(200, { data: mine.map((l) => ({ id: l.id, type: 'appStoreVersionLocalizations', attributes: { locale: l.locale, whatsNew: l.whatsNew ?? null } })) });
    }
    if (method === 'PATCH' && (m = path.match(/^\/v1\/appStoreVersionLocalizations\/([^/]+)$/))) {
      s.versionLocalizations.find((l) => l.id === m[1]).whatsNew = a.whatsNew;
      return reply(200, { data: body.data });
    }
    if (method === 'GET' && path === '/v1/reviewSubmissions') {
      if (!p['filter[app]']) return refuse(400, 'A filter is required', 'filter[app]');
      const states = p['filter[state]'].split(',');
      return reply(200, { data: s.submissions.filter((x) => states.includes(x.state)).map(submissionJson) });
    }
    if (method === 'POST' && path === '/v1/reviewSubmissions') {
      if (s.submissions.some((x) => ['READY_FOR_REVIEW', 'UNRESOLVED_ISSUES'].includes(x.state))) {
        return refuse(409, 'There is already a review submission in progress');
      }
      const made = { id: id('submission'), state: 'READY_FOR_REVIEW', items: [] };
      s.submissions.push(made);
      return reply(201, { data: submissionJson(made) });
    }
    if (method === 'GET' && (m = path.match(/^\/v1\/reviewSubmissions\/([^/]+)\/items$/))) {
      const sub = s.submissions.find((x) => x.id === m[1]);
      const included = (p.include ?? '').split(',').includes('appStoreVersion');
      return reply(200, {
        data: sub.items.map((it, i) => ({
          id: `${sub.id}-item-${i}`,
          type: 'reviewSubmissionItems',
          relationships: { appStoreVersion: included && it.version ? { data: { type: 'appStoreVersions', id: it.version } } : {} },
        })),
      });
    }
    if (method === 'POST' && path === '/v1/reviewSubmissionItems') {
      const sub = s.submissions.find((x) => x.id === body.data.relationships.reviewSubmission.data.id);
      const vid = body.data.relationships.appStoreVersion.data.id;
      if (s.submissions.some((x) => x.items.some((it) => it.version === vid))) return refuse(409, 'The version is already in a review submission');
      sub.items.push({ version: vid });
      const v = version(vid);
      if (readyAfter === 0) v.state = 'READY_FOR_REVIEW';
      else v.readyIn = readyAfter;
      return reply(201, { data: { id: id('item'), type: 'reviewSubmissionItems' } });
    }
    if (method === 'PATCH' && (m = path.match(/^\/v1\/reviewSubmissions\/([^/]+)$/))) {
      const sub = s.submissions.find((x) => x.id === m[1]);
      if (!sub.items.length) return refuse(409, 'The submission has no items');
      const versions = sub.items.filter((it) => it.version).map((it) => version(it.version));
      if (versions.some((v) => v.state !== 'READY_FOR_REVIEW')) {
        return refuse(409, 'Submission not ready', 'Version is not ready to be submitted yet, please try again later.');
      }
      sub.state = 'WAITING_FOR_REVIEW';
      for (const v of versions) v.state = 'WAITING_FOR_REVIEW';
      return reply(200, { data: submissionJson(sub) });
    }
    return refuse(404, 'Not in the fake', `${method} ${path}`);
  }

  return { fetch, state: s, calls, failures, writes: () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`) };
}

async function run(fake, options = {}) {
  const lines = [];
  const log = (line) => lines.push(line);
  const api = connect({ keyId: 'KEY123', issuerId: 'issuer-1', privateKey: PEM, fetch: fake.fetch, sleep: async () => {}, dryRun: options.dryRun, log });
  await submit(api, {
    bundleId: 'live.hyperfluid.krikbuzz',
    version: '0.2.11',
    build: '29420000',
    target: 'production',
    notes: 'Ask Siri to add someone to a group.',
    log,
    sleep: async () => {},
    now: () => 0,
    ...options,
  });
  return lines;
}

const released = { id: 'v-0.2.9', versionString: '0.2.9', state: 'READY_FOR_DISTRIBUTION', build: 'build-old' };

test('the token is ES256, signed with the key, for App Store Connect, and lives under 20 minutes', () => {
  const jwt = token({ keyId: 'KEY123', issuerId: 'issuer-1', privateKey: PEM }, 1_700_000_000_000);
  const [header, payload, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(claims.iss, 'issuer-1');
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.equal(claims.iat, 1_700_000_000);
  assert.ok(claims.exp - claims.iat <= 20 * 60);
  const ok = crypto.verify('sha256', Buffer.from(`${header}.${payload}`), { key: PUBLIC, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
  assert.ok(ok);
});

test('every request carries a token', async () => {
  const fake = fakeAppStore({ versions: [released] });
  await run(fake);
  assert.ok(fake.calls.every((c) => /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(c.auth)));
});

test('waits for Apple to list the build and process it', async () => {
  const fake = fakeAppStore({ builds: [], groups: [{ id: 'g-team', name: 'Team', internal: true, all: true }] });
  let ticks = 0;
  const sleep = async () => {
    ticks += 1;
    if (ticks === 2) fake.state.builds.push({ ...BUILD, processingState: 'PROCESSING' });
    if (ticks === 4) fake.state.builds[0].processingState = 'VALID';
  };
  const lines = await run(fake, { target: 'internal', sleep });
  const said = lines.filter((l) => l.startsWith('Build '));
  assert.deepEqual(said, ['Build 29420000 of v0.2.11: not listed yet', 'Build 29420000 of v0.2.11: PROCESSING', 'Build 29420000 of v0.2.11: VALID']);
});

test("stops when Apple can't process the build", async () => {
  const fake = fakeAppStore({ builds: [{ ...BUILD, processingState: 'INVALID' }] });
  await assert.rejects(run(fake), /couldn't process build 29420000 of v0.2.11 \(INVALID\)/);
  assert.deepEqual(fake.writes(), []);
});

test('gives up after the wait, and says to re-run', async () => {
  const fake = fakeAppStore({ builds: [] });
  let clock = 0;
  await assert.rejects(
    run(fake, { waitMinutes: 2, now: () => clock, sleep: async (ms) => void (clock += ms) }),
    /still not listed yet after 2 minutes\. Once App Store Connect lists it as processed, re-run this job/,
  );
  assert.equal(fake.calls.filter((c) => c.path === '/v1/builds').length, 5);
});

test('internal: What to Test, and the internal groups that need the build added, nothing else', async () => {
  const fake = fakeAppStore({
    groups: [
      { id: 'g-team', name: 'Team', internal: true, all: true },
      { id: 'g-friends', name: 'Friends', internal: true, all: false },
      { id: 'g-public', name: 'Public', internal: false },
    ],
    betaLocalizations: [{ id: 'beta-loc-1', build: 'build-new', locale: 'en-US' }],
  });
  await run(fake, { target: 'internal' });
  assert.deepEqual(fake.writes(), ['PATCH /v1/betaBuildLocalizations/beta-loc-1', 'POST /v1/betaGroups/g-friends/relationships/builds']);
  assert.equal(fake.state.betaLocalizations[0].whatsNew, 'Ask Siri to add someone to a group.');
  assert.deepEqual(fake.state.groupBuilds, { 'g-friends': ['build-new'] });
});

test("internal: makes What to Test in the app's language when the build has none", async () => {
  const fake = fakeAppStore({ groups: [] });
  const lines = await run(fake, { target: 'internal' });
  assert.deepEqual(fake.state.betaLocalizations, [{ id: 'beta-loc-1', build: 'build-new', locale: 'en-US', whatsNew: 'Ask Siri to add someone to a group.' }]);
  assert.ok(lines.some((l) => l.startsWith('TestFlight has no internal group')));
});

test('external: every external group gets it, and it goes to Beta App Review once ready', async () => {
  const fake = fakeAppStore({
    builds: [{ ...BUILD, external: ['PROCESSING', 'IN_EXPORT_COMPLIANCE_REVIEW', 'READY_FOR_BETA_SUBMISSION'] }],
    groups: [
      { id: 'g-team', name: 'Team', internal: true },
      { id: 'g-friends', name: 'Friends', internal: false },
      { id: 'g-public', name: 'Public link', internal: false },
    ],
  });
  await run(fake, { target: 'external' });
  assert.deepEqual(fake.state.groupBuilds, { 'g-friends': ['build-new'], 'g-public': ['build-new'] });
  assert.deepEqual(fake.state.betaReviews, ['build-new']);
  assert.equal(fake.state.betaLocalizations[0].whatsNew, 'Ask Siri to add someone to a group.');
});

test('external: a build already approved or in review is not sent again', async () => {
  for (const state of ['WAITING_FOR_BETA_REVIEW', 'BETA_APPROVED', 'IN_BETA_TESTING']) {
    const fake = fakeAppStore({ builds: [{ ...BUILD, external: state }], groups: [{ id: 'g-friends', name: 'Friends', internal: false }] });
    await run(fake, { target: 'external' });
    assert.deepEqual(fake.state.betaReviews, [], state);
  }
});

test('external: without an external group it says to make one', async () => {
  const fake = fakeAppStore({ groups: [{ id: 'g-team', name: 'Team', internal: true }] });
  await assert.rejects(run(fake, { target: 'external' }), /no external group/);
  assert.deepEqual(fake.state.betaReviews, []);
});

test('external: a build missing its encryption answer points at app.json', async () => {
  const fake = fakeAppStore({ builds: [{ ...BUILD, external: 'MISSING_EXPORT_COMPLIANCE' }], groups: [{ id: 'g', name: 'Friends', internal: false }] });
  await assert.rejects(run(fake, { target: 'external' }), /usesNonExemptEncryption/);
});

test("production: makes the version, gives it the build and What's New, and sends it to App Review", async () => {
  const fake = fakeAppStore({ versions: [released] });
  await run(fake);
  assert.deepEqual(fake.writes(), [
    'POST /v1/appStoreVersions',
    'PATCH /v1/appStoreVersions/version-1/relationships/build',
    'PATCH /v1/appStoreVersionLocalizations/loc-2',
    'PATCH /v1/appStoreVersionLocalizations/loc-3',
    'POST /v1/reviewSubmissions',
    'POST /v1/reviewSubmissionItems',
    'PATCH /v1/reviewSubmissions/submission-4',
  ]);
  const made = fake.state.versions.find((v) => v.versionString === '0.2.11');
  assert.deepEqual(made, { id: 'version-1', versionString: '0.2.11', state: 'WAITING_FOR_REVIEW', releaseType: 'AFTER_APPROVAL', platform: 'IOS', build: 'build-new' });
  const notes = fake.state.versionLocalizations.filter((l) => l.version === made.id).map((l) => l.whatsNew);
  assert.deepEqual(notes, ['Ask Siri to add someone to a group.', 'Ask Siri to add someone to a group.']);
  assert.equal(fake.state.submissions[0].state, 'WAITING_FOR_REVIEW');
});

test('production: an unsent version becomes this one, since App Store Connect keeps one at a time', async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.10', versionString: '0.2.10', state: 'PREPARE_FOR_SUBMISSION', build: 'build-older' }] });
  const lines = await run(fake);
  assert.ok(!fake.writes().includes('POST /v1/appStoreVersions'));
  const v = fake.state.versions.find((x) => x.id === 'v-0.2.10');
  assert.deepEqual([v.versionString, v.build, v.releaseType, v.state], ['0.2.11', 'build-new', 'AFTER_APPROVAL', 'WAITING_FOR_REVIEW']);
  assert.ok(lines.includes('Renamed the unsent v0.2.10 to v0.2.11'));
});

test('production: picks up a submission that was made and not sent', async () => {
  const fake = fakeAppStore({
    versions: [released, { id: 'v-0.2.11', versionString: '0.2.11', state: 'READY_FOR_REVIEW', build: 'build-new' }],
    submissions: [{ id: 'sub-1', state: 'READY_FOR_REVIEW', items: [{ version: 'v-0.2.11' }] }],
  });
  await run(fake);
  assert.ok(!fake.writes().includes('POST /v1/reviewSubmissions'));
  assert.ok(!fake.writes().includes('POST /v1/reviewSubmissionItems'));
  assert.equal(fake.writes().at(-1), 'PATCH /v1/reviewSubmissions/sub-1');
  assert.equal(fake.state.versions[1].state, 'WAITING_FOR_REVIEW');
});

test('production: a submission App Review sent back stops it before anything changes', async () => {
  const fake = fakeAppStore({
    versions: [released, { id: 'v-0.2.11', versionString: '0.2.11', state: 'REJECTED', build: 'build-older' }],
    submissions: [{ id: 'sub-1', state: 'UNRESOLVED_ISSUES', items: [{ version: 'v-0.2.11' }] }],
  });
  await assert.rejects(run(fake), /App Review sent a submission back/);
  assert.deepEqual(fake.writes(), []);
});

test('production: an unsent submission holding something else stops it before anything changes', async () => {
  const fake = fakeAppStore({
    versions: [released],
    submissions: [{ id: 'sub-1', state: 'READY_FOR_REVIEW', items: [{ event: 'event-1' }] }],
  });
  await assert.rejects(run(fake), /holds 1 other item\(s\)/);
  assert.deepEqual(fake.writes(), []);
});

test('production: a version left ready for review with no submission gets one, with it in it', async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.11', versionString: '0.2.11', state: 'READY_FOR_REVIEW' }] });
  await run(fake);
  assert.deepEqual(fake.state.submissions[0].items, [{ version: 'v-0.2.11' }]);
  assert.equal(fake.state.versions[1].state, 'WAITING_FOR_REVIEW');
});

test('production: waits for the version to be ready for review before sending it', async () => {
  const fake = fakeAppStore({ versions: [released], readyAfter: 4 });
  const lines = await run(fake);
  const looks = fake.calls.filter((c) => c.method === 'GET' && c.path === '/v1/appStoreVersions/version-1');
  assert.equal(looks.length, 4);
  assert.ok(lines.includes('Waiting for App Store Connect to have v0.2.11 ready for review (PREPARE_FOR_SUBMISSION)'));
  assert.equal(fake.state.submissions[0].state, 'WAITING_FOR_REVIEW');
});

test("production: a version that never gets ready ends with Apple's own words", async () => {
  const fake = fakeAppStore({ versions: [released], readyAfter: 1000 });
  await assert.rejects(run(fake), /Version is not ready to be submitted yet/);
  assert.equal(fake.calls.filter((c) => c.method === 'PATCH' && c.path === '/v1/reviewSubmissions/submission-4').length, 3);
});

test("production: a version with no localizations stops before it's sent", async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.10', versionString: '0.2.10', state: 'PREPARE_FOR_SUBMISSION' }], versionLocalizations: [] });
  await assert.rejects(run(fake), /no App Store localizations/);
  assert.equal(fake.state.submissions.length, 0);
});

test('a build uploaded for internal testers only goes nowhere else', async () => {
  for (const target of ['external', 'production']) {
    const fake = fakeAppStore({ builds: [{ ...BUILD, audience: 'INTERNAL_ONLY' }], groups: [{ id: 'g', name: 'Friends', internal: false }], versions: [released] });
    await assert.rejects(run(fake, { target }), /internal testers only/);
    assert.deepEqual(fake.writes(), [], target);
  }
});

test('production: another version with Apple stops it before anything changes', async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.10', versionString: '0.2.10', state: 'WAITING_FOR_REVIEW', build: 'build-older' }] });
  await assert.rejects(run(fake), /v0\.2\.10 is with Apple \(WAITING_FOR_REVIEW\)/);
  assert.deepEqual(fake.writes(), []);
});

test('production: running again after it was sent changes nothing', async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.11', versionString: '0.2.11', state: 'WAITING_FOR_REVIEW', build: 'build-new' }] });
  const lines = await run(fake);
  assert.deepEqual(fake.writes(), []);
  assert.ok(lines.at(-1).endsWith('nothing to do'));
});

test('production: the same version with Apple on another build is refused', async () => {
  const fake = fakeAppStore({ versions: [released, { id: 'v-0.2.11', versionString: '0.2.11', state: 'IN_REVIEW', build: 'build-older' }] });
  await assert.rejects(run(fake), /already with Apple \(IN_REVIEW\) with another build/);
  assert.deepEqual(fake.writes(), []);
});

test('production: a version already out is refused', async () => {
  const fake = fakeAppStore({ versions: [{ ...released, versionString: '0.2.11' }] });
  await assert.rejects(run(fake), /already out on the App Store \(READY_FOR_DISTRIBUTION\); publish a new version/);
});

test("Apple's reasons for refusing a submission are in the error", async () => {
  const fake = fakeAppStore({ versions: [released] });
  fake.failures.push({
    method: 'PATCH',
    path: '/v1/reviewSubmissions/submission-4',
    status: 409,
    body: {
      errors: [
        {
          status: '409',
          title: 'Submission could not be submitted',
          meta: { associatedErrors: { '/v1/appStoreVersions/version-1': [{ title: 'Missing', detail: "What's New is required" }] } },
        },
      ],
    },
  });
  await assert.rejects(run(fake), /PATCH \/v1\/reviewSubmissions\/submission-4 with 409: Submission could not be submitted; Missing: What's New is required/);
});

test('a dry run reads and changes nothing', async () => {
  const fake = fakeAppStore({ versions: [released] });
  const lines = await run(fake, { dryRun: true });
  assert.deepEqual(fake.writes(), []);
  assert.ok(lines.some((l) => l.startsWith('  would POST /v1/appStoreVersions')));
  assert.ok(lines.some((l) => l.startsWith('  would PATCH /v1/reviewSubmissions/dry-run')));
});

test('reads are tried again on a 5xx; writes are not', async () => {
  const fake = fakeAppStore({ versions: [released] });
  fake.failures.push({ method: 'GET', path: '/v1/apps', status: 503, body: 'unavailable' });
  await run(fake);
  assert.equal(fake.calls.filter((c) => c.path === '/v1/apps').length, 2);

  const again = fakeAppStore({ versions: [released] });
  again.failures.push({ method: 'POST', path: '/v1/appStoreVersions', status: 500, body: { errors: [{ title: 'Oops' }] } });
  await assert.rejects(run(again), /POST \/v1\/appStoreVersions with 500: Oops/);
  assert.equal(again.calls.filter((c) => c.method === 'POST').length, 1);
});

test('notes are needed, and long ones are cut at a line to fit', async () => {
  await assert.rejects(run(fakeAppStore({ versions: [released] }), { notes: '  ' }), /What's New/);
  await assert.rejects(run(fakeAppStore(), { notes: '', target: 'internal' }), /What to Test/);

  const fake = fakeAppStore({ versions: [released] });
  const long = Array.from({ length: 200 }, (_, i) => `- Change number ${i} to the app`).join('\n');
  await run(fake, { notes: long });
  const sent = fake.state.versionLocalizations.find((l) => l.whatsNew).whatsNew;
  assert.ok(sent.length <= 4000);
  assert.ok(sent.endsWith('to the app\n…'));
});

test('an unknown target is refused', async () => {
  await assert.rejects(run(fakeAppStore(), { target: 'beta' }), /TARGET must be one of internal, external, production/);
});
