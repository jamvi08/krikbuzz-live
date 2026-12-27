#!/usr/bin/env node
// From sattle-tech/sattle: see LICENSE-sattle.
// Sends a build that scripts/ios-release.sh uploaded on from App Store Connect, once Apple has
// processed it, to one of three places:
//
//   internal     TestFlight's internal testers: every internal group that doesn't already get
//                every build has it added. No review.
//   external     TestFlight's external testers: every external group has it added, and it goes to
//                Beta App Review, after which Apple sends it to them.
//   production   the App Store: the version is made (or the unsent one renamed to it), given the
//                build and its What's New, set to release once approved, and sent to App Review.
//
//   TARGET=production VERSION_NAME=0.2.11 BUILD_NUMBER=29420000 RELEASE_NOTES_FILE=notes.txt \
//   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=AuthKey.p8 node scripts/app-store-submit.mjs
//
// Inputs:
//
//   TARGET                internal, external or production
//   VERSION_NAME          X.Y.Z, as the build was uploaded
//   BUILD_NUMBER          its build number
//   RELEASE_NOTES_FILE    What to Test for TestFlight, or What's New for the App Store
//   ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH
//                         an App Store Connect API key (.p8) with the App Manager role
//   BUNDLE_ID             default: ios.bundleIdentifier in app.json
//   WAIT_MINUTES          how long to wait for Apple to process the build    (default: 90; dry run: 0)
//   DRY_RUN               1 reads everything and says what it would change, changing nothing
//
// Every step looks first, so running it again after a failure picks up where it stopped. What
// could stop a submission (another version with Apple, a submission App Review sent back, one
// holding something else) is checked before anything is changed.
// No dependencies: Node's own fetch and crypto.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TARGETS = ['internal', 'external', 'production'];
const API = 'https://api.appstoreconnect.apple.com';
// App Store Connect's limit for What's New and What to Test.
const NOTES_LIMIT = 4000;
// What a write returns in a dry run, and what reads under it find.
const DRY_ID = 'dry-run';

// A version App Store Connect still lets us change. READY_FOR_REVIEW is one added to a review
// submission that hasn't been sent.
const EDITABLE = new Set([
  'PREPARE_FOR_SUBMISSION',
  'READY_FOR_REVIEW',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
]);
// One that's with Apple, or approved and not yet out. App Store Connect makes no new version
// while one of these is there.
const WITH_APPLE = new Set([
  'WAITING_FOR_REVIEW',
  'IN_REVIEW',
  'WAITING_FOR_EXPORT_COMPLIANCE',
  'PENDING_DEVELOPER_RELEASE',
  'PENDING_APPLE_RELEASE',
  'ACCEPTED',
  'PROCESSING_FOR_DISTRIBUTION',
]);
// Adding a version to a review submission moves it to READY_FOR_REVIEW a little later, and App
// Store Connect won't send the submission before that (fastlane#20065): how often to look, how long apart.
const READY_CHECKS = 20;
const READY_CHECK_SECONDS = 15;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const query = (path, params) => `${path}?${new URLSearchParams(params)}`;
const stateOf = (version) => version.attributes.appVersionState ?? version.attributes.appStoreState;

export class AppStoreConnectError extends Error {
  constructor(method, path, status, body) {
    const errors = Array.isArray(body?.errors) ? body.errors : [];
    // A refused submission says why in meta.associatedErrors, keyed by what's missing.
    const reasons = errors.flatMap((e) => [e, ...Object.values(e.meta?.associatedErrors ?? {}).flat()]);
    const said = reasons.length
      ? reasons.map((e) => [e.title, e.detail].filter(Boolean).join(': ')).join('; ')
      : String(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 500);
    super(`App Store Connect answered ${method} ${path.split('?')[0]} with ${status}: ${said}`);
    this.status = status;
  }
}

// An App Store Connect API token: ES256, signed with the key, good for 20 minutes at most.
export function token({ keyId, issuerId, privateKey }, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${part({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${part({
    iss: issuerId,
    iat,
    exp: iat + 15 * 60,
    aud: 'appstoreconnect-v1',
  })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${signature.toString('base64url')}`;
}

// get, post and patch on the API. Reads are tried again on a network error, a 5xx or a 429;
// writes only on a 429, which Apple sends before doing anything, so none is made twice.
export function connect({ keyId, issuerId, privateKey, fetch = globalThis.fetch, sleep = wait, dryRun = false, log = console.log, base = API }) {
  async function send(method, path, body) {
    for (let attempt = 1; ; attempt++) {
      const last = attempt === 4;
      let res;
      try {
        res = await fetch(base + path, {
          method,
          headers: {
            authorization: `Bearer ${token({ keyId, issuerId, privateKey })}`,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (err) {
        if (method !== 'GET' || last) throw err;
        await sleep(2 ** attempt * 1000);
        continue;
      }
      const again = res.status === 429 || (method === 'GET' && res.status >= 500);
      if (again && !last) {
        await sleep(2 ** attempt * 1000);
        continue;
      }
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      if (!res.ok) throw new AppStoreConnectError(method, path, res.status, json);
      return json;
    }
  }
  const write = (method) => async (path, body) => {
    if (!dryRun) return send(method, path, body);
    log(`  would ${method} ${path} ${JSON.stringify(body?.data?.attributes ?? body?.data ?? {})}`);
    return { data: { id: DRY_ID, type: body?.data?.type, attributes: body?.data?.attributes ?? {} } };
  };
  return {
    dryRun,
    // What a dry run made isn't there to read.
    get: async (path) => (dryRun && path.includes(DRY_ID) ? { data: [] } : send('GET', path)),
    post: write('POST'),
    patch: write('PATCH'),
  };
}

export async function submit(api, options) {
  const { bundleId, version, build, target, log = console.log, sleep = wait, now = Date.now } = options;
  const { waitMinutes = 90, pollSeconds = 30 } = options;
  if (!TARGETS.includes(target)) throw new Error(`TARGET must be one of ${TARGETS.join(', ')}, got '${target}'`);
  const notes = trimNotes(options.notes);
  if (!notes) throw new Error(target === 'production' ? "the App Store needs What's New: give release notes" : 'TestFlight needs What to Test: give release notes');

  const app = await findApp(api, bundleId);
  log(`${app.attributes.name} (${bundleId}), Apple ID ${app.id}`);
  const deadline = now() + waitMinutes * 60_000;
  const timing = { log, sleep, now, deadline, pollSeconds, waitMinutes };
  const uploaded = await waitForBuild(api, app, version, build, timing);

  if (target !== 'internal' && uploaded.attributes.buildAudienceType === 'INTERNAL_ONLY') {
    throw new Error(`build ${build} was uploaded for internal testers only (INTERNAL_ONLY=1), so it can't go to ${target}`);
  }
  if (target === 'production') await toAppStore(api, app, uploaded, { version, notes, log, sleep });
  else await toTestFlight(api, app, uploaded, { external: target === 'external', notes, ...timing });
}

function trimNotes(notes) {
  const text = String(notes ?? '').trim();
  if (text.length <= NOTES_LIMIT) return text;
  // A list of changes is cut at a line, with a mark that there was more.
  const cut = text.slice(0, NOTES_LIMIT - 2);
  return `${cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : cut.length)}\n…`;
}

async function findApp(api, bundleId) {
  const { data } = await api.get(query('/v1/apps', { 'filter[bundleId]': bundleId }));
  const app = data.find((a) => a.attributes.bundleId === bundleId);
  if (!app) throw new Error(`App Store Connect has no app with the bundle ID ${bundleId}, or this key can't see it`);
  return app;
}

// A build shows up in the API a few minutes after the upload, then takes 5 to 30 minutes, now
// and then more, to process.
async function waitForBuild(api, app, version, build, { log, sleep, now, deadline, pollSeconds, waitMinutes }) {
  let said;
  for (;;) {
    const { data } = await api.get(
      query('/v1/builds', {
        'filter[app]': app.id,
        'filter[version]': build,
        'filter[preReleaseVersion.version]': version,
        // Without it, App Store Connect may list only the builds it has finished with.
        'filter[processingState]': 'PROCESSING,FAILED,INVALID,VALID',
        limit: '1',
      }),
    );
    const found = data[0];
    const state = found ? found.attributes.processingState : 'not listed yet';
    if (state !== said) log(`Build ${build} of v${version}: ${state}`);
    said = state;
    if (state === 'VALID') return found;
    if (state === 'FAILED' || state === 'INVALID') {
      throw new Error(`Apple couldn't process build ${build} of v${version} (${state}); its email to the account holder says why`);
    }
    if (now() >= deadline) {
      throw new Error(
        `build ${build} of v${version} is still ${state} after ${waitMinutes} minutes. Once App Store Connect lists it as processed, re-run this job`,
      );
    }
    await sleep(pollSeconds * 1000);
  }
}

async function toTestFlight(api, app, build, { external, notes, log, sleep, now, deadline, pollSeconds }) {
  await setWhatToTest(api, app, build, notes, log);
  const { data: groups } = await api.get(query('/v1/betaGroups', { 'filter[app]': app.id, limit: '200' }));
  const chosen = groups.filter((g) => Boolean(g.attributes.isInternalGroup) !== external);

  if (!external) {
    if (!chosen.length) log('TestFlight has no internal group: the build is there for the team, and reaches no tester by itself');
    for (const group of chosen) {
      if (group.attributes.hasAccessToAllBuilds) {
        log(`${group.attributes.name} gets every build by itself`);
        continue;
      }
      await addToGroup(api, group, build, log);
    }
    return;
  }

  if (!chosen.length) {
    throw new Error('TestFlight has no external group to send the build to. Make one in App Store Connect (TestFlight, External Testing), then re-run this job');
  }
  for (const group of chosen) await addToGroup(api, group, build, log);

  // Beta App Review. Apple reviews the first build of a version; later ones usually go through at once.
  for (;;) {
    const { data: detail } = await api.get(`/v1/builds/${build.id}/buildBetaDetail`);
    const state = detail.attributes.externalBuildState;
    switch (state) {
      case 'PROCESSING':
      case 'IN_EXPORT_COMPLIANCE_REVIEW':
        if (now() >= deadline) throw new Error(`the build is still ${state} for external testing; re-run this job in a while`);
        await sleep(pollSeconds * 1000);
        continue;
      case 'READY_FOR_BETA_SUBMISSION':
        await api.post('/v1/betaAppReviewSubmissions', {
          data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } },
        });
        log('Sent to Beta App Review. External testers get it once Apple approves it, usually within a day');
        return;
      case 'WAITING_FOR_BETA_REVIEW':
      case 'IN_BETA_REVIEW':
        log(`Already with Beta App Review (${state})`);
        return;
      case 'BETA_APPROVED':
      case 'READY_FOR_BETA_TESTING':
      case 'IN_BETA_TESTING':
        log(`Approved for external testing (${state}): the groups above have it`);
        return;
      case 'MISSING_EXPORT_COMPLIANCE':
        throw new Error("the build doesn't say whether it uses encryption: app.json's ios.config.usesNonExemptEncryption should");
      default:
        throw new Error(`the build can't go to external testers: TestFlight says ${state}`);
    }
  }
}

async function setWhatToTest(api, app, build, notes, log) {
  const { data } = await api.get(`/v1/builds/${build.id}/betaBuildLocalizations`);
  for (const loc of data) {
    await api.patch(`/v1/betaBuildLocalizations/${loc.id}`, {
      data: { type: 'betaBuildLocalizations', id: loc.id, attributes: { whatsNew: notes } },
    });
  }
  if (!data.length) {
    await api.post('/v1/betaBuildLocalizations', {
      data: {
        type: 'betaBuildLocalizations',
        attributes: { locale: app.attributes.primaryLocale ?? 'en-US', whatsNew: notes },
        relationships: { build: { data: { type: 'builds', id: build.id } } },
      },
    });
  }
  log('Set What to Test');
}

async function addToGroup(api, group, build, log) {
  await api.post(`/v1/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
  log(`Added to ${group.attributes.name}`);
}

async function toAppStore(api, app, build, { version, notes, log, sleep }) {
  const { data: versions } = await api.get(query(`/v1/apps/${app.id}/appStoreVersions`, { 'filter[platform]': 'IOS', limit: '200' }));
  const same = versions.find((v) => v.attributes.versionString === version);

  if (same && !EDITABLE.has(stateOf(same))) {
    const state = stateOf(same);
    if (!WITH_APPLE.has(state)) throw new Error(`v${version} is already out on the App Store (${state}); publish a new version`);
    const { data: attached } = await api.get(`/v1/appStoreVersions/${same.id}/build`);
    if (attached?.id === build.id) {
      log(`v${version} is already with Apple (${state}) with this build; nothing to do`);
      return;
    }
    throw new Error(`v${version} is already with Apple (${state}) with another build. Publish a new version, or remove it from review in App Store Connect and re-run this job`);
  }
  const busy = !same && versions.find((v) => WITH_APPLE.has(stateOf(v)));
  if (busy) {
    throw new Error(
      `v${busy.attributes.versionString} is with Apple (${stateOf(busy)}), and App Store Connect makes no new version until it's out or taken back from review`,
    );
  }
  // App Store Connect keeps one unsent version at a time, so an unsent one becomes this one.
  const unsent = !same && versions.find((v) => EDITABLE.has(stateOf(v)));
  const reused = same || unsent;

  // And one open review submission per platform. Everything that could stop it is looked at
  // before anything changes.
  const { data: open } = await api.get(
    query('/v1/reviewSubmissions', { 'filter[app]': app.id, 'filter[platform]': 'IOS', 'filter[state]': 'READY_FOR_REVIEW,UNRESOLVED_ISSUES' }),
  );
  if (open.some((x) => x.attributes.state === 'UNRESOLVED_ISSUES')) {
    throw new Error("App Review sent a submission back. Answer it in App Store Connect (App Review, in the app's sidebar), then re-run this job");
  }
  let submission = open[0];
  let items = [];
  if (submission) {
    ({ data: items } = await api.get(query(`/v1/reviewSubmissions/${submission.id}/items`, { include: 'appStoreVersion', limit: '50' })));
    const others = items.filter((i) => !reused || i.relationships?.appStoreVersion?.data?.id !== reused.id);
    if (others.length) {
      throw new Error(`the unsent review submission in App Store Connect holds ${others.length} other item(s). Send or remove them there, then re-run this job`);
    }
  }

  const settings = { releaseType: 'AFTER_APPROVAL' };
  let target = reused;
  if (same) {
    await api.patch(`/v1/appStoreVersions/${same.id}`, { data: { type: 'appStoreVersions', id: same.id, attributes: settings } });
  } else if (unsent) {
    await api.patch(`/v1/appStoreVersions/${unsent.id}`, {
      data: { type: 'appStoreVersions', id: unsent.id, attributes: { versionString: version, ...settings } },
    });
    log(`Renamed the unsent v${unsent.attributes.versionString} to v${version}`);
  } else {
    const made = await api.post('/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: version, ...settings },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    });
    log(`Made v${version} in App Store Connect`);
    target = made.data;
  }

  await api.patch(`/v1/appStoreVersions/${target.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
  log(`Gave v${version} build ${build.attributes.version}`);

  const { data: localizations } = await api.get(`/v1/appStoreVersions/${target.id}/appStoreVersionLocalizations`);
  if (!localizations.length && !api.dryRun) {
    throw new Error(`v${version} has no App Store localizations to put What's New in. Fill it in in App Store Connect, then re-run this job`);
  }
  for (const loc of localizations) {
    await api.patch(`/v1/appStoreVersionLocalizations/${loc.id}`, {
      data: { type: 'appStoreVersionLocalizations', id: loc.id, attributes: { whatsNew: notes } },
    });
  }
  log(`Set What's New (${localizations.map((l) => l.attributes.locale).join(', ')})`);

  if (!submission) {
    const made = await api.post('/v1/reviewSubmissions', {
      data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app.id } } } },
    });
    submission = made.data;
  }
  if (!items.some((i) => i.relationships?.appStoreVersion?.data?.id === target.id)) {
    await api.post('/v1/reviewSubmissionItems', {
      data: {
        type: 'reviewSubmissionItems',
        relationships: {
          reviewSubmission: { data: { type: 'reviewSubmissions', id: submission.id } },
          appStoreVersion: { data: { type: 'appStoreVersions', id: target.id } },
        },
      },
    });
  }
  if (!api.dryRun) await waitUntilReady(api, target, version, { log, sleep });

  const send = { data: { type: 'reviewSubmissions', id: submission.id, attributes: { submitted: true } } };
  for (let attempt = 1; ; attempt++) {
    try {
      await api.patch(`/v1/reviewSubmissions/${submission.id}`, send);
      break;
    } catch (err) {
      // "Not ready to be submitted yet" can outlast the version's own state by a moment. Any
      // other refusal says what's missing, and trying again won't fill it in.
      const notReady = err instanceof AppStoreConnectError && err.status === 409 && /not ready/i.test(err.message);
      if (!notReady || attempt === 3) throw err;
      await sleep(READY_CHECK_SECONDS * 1000);
    }
  }
  log(`Sent v${version} to App Review. It goes on the App Store by itself once approved, usually within a day`);
}

async function waitUntilReady(api, target, version, { log, sleep }) {
  for (let check = 1; check <= READY_CHECKS; check++) {
    const { data } = await api.get(`/v1/appStoreVersions/${target.id}`);
    if (stateOf(data) === 'READY_FOR_REVIEW') return;
    if (check === 1) log(`Waiting for App Store Connect to have v${version} ready for review (${stateOf(data)})`);
    await sleep(READY_CHECK_SECONDS * 1000);
  }
  // Sending it says why, if it still isn't.
}

async function main(env = process.env) {
  const need = (name) => {
    if (!env[name]) throw new Error(`set ${name}`);
    return env[name];
  };
  const dryRun = env.DRY_RUN === '1';
  const version = need('VERSION_NAME');
  const build = need('BUILD_NUMBER');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`VERSION_NAME must be X.Y.Z, got '${version}'`);
  if (!/^\d+$/.test(build)) throw new Error(`BUILD_NUMBER must be a number, got '${build}'`);
  const appJson = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const api = connect({
    keyId: need('ASC_KEY_ID'),
    issuerId: need('ASC_ISSUER_ID'),
    privateKey: fs.readFileSync(need('ASC_KEY_PATH'), 'utf8'),
    dryRun,
  });
  if (dryRun) console.log('Dry run: reading only');
  await submit(api, {
    bundleId: env.BUNDLE_ID || appJson.expo.ios.bundleIdentifier,
    version,
    build,
    target: need('TARGET'),
    notes: fs.readFileSync(need('RELEASE_NOTES_FILE'), 'utf8'),
    waitMinutes: Number(env.WAIT_MINUTES ?? (dryRun ? 0 : 90)),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // An annotation on the run's summary page in Actions.
    console.error(`${process.env.GITHUB_ACTIONS === 'true' ? '::error::' : 'error: '}${err.message}`);
    process.exitCode = 1;
  });
}
