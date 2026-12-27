/**
 * Checks a running site the way the judges will.
 *   npm run check:live -- https://your-site 50 25
 * Arguments: site URL, number of fans, seconds to listen.
 */
import { setTimeout as sleep } from 'node:timers/promises';

const site = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const fanCount = Number(process.argv[3] ?? 50);
const seconds = Number(process.argv[4] ?? 25);
const problems: string[] = [];

type Fan = { ws: WebSocket; seqs: number[]; at: number[]; delays: number[]; joining: number; joined: number };

function join(since: number): Promise<Fan> {
  const ws = new WebSocket(`${site.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  const asked = performance.now();
  const fan: Fan = { ws, seqs: [], at: [], delays: [], joining: 0, joined: Infinity };
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type !== 'ball') return;
    fan.seqs.push(message.seq);
    fan.at.push(performance.now());
    // A ball from before they were connected is one they had missed. It is not a late one.
    if (Date.parse(message.ts) >= fan.joined) fan.delays.push(Date.now() - Date.parse(message.ts));
  };
  return new Promise((ok, fail) => {
    ws.onopen = () => {
      fan.joining = performance.now() - asked;
      fan.joined = Date.now();
      ok(fan);
    };
    ws.onerror = () => fail(new Error(`cannot connect to ${ws.url}`));
  });
}

const gapless = (seqs: number[], from: number) => seqs.every((seq, i) => seq === from + 1 + i);

const health = await (await fetch(`${site}/api/health`)).json();
if (health.status !== 'ok') problems.push(`health said ${JSON.stringify(health)}`);
const { matches } = await (await fetch(`${site}/api/matches`)).json();
const from: number = matches.find((m: { id: string }) => m.id === 'demo').lastSeq;

const fans = await Promise.all(Array.from({ length: fanCount }, () => join(from)));
console.log(`${fanCount} fans connected at seq ${from}, listening for ${seconds}s`);

// Halfway through, one extra fan drops off and comes back.
const dropper = await join(from);
await sleep(seconds * 400);
dropper.ws.close();
const lastSeen = dropper.seqs.at(-1) ?? from;
await sleep(seconds * 400);
const returned = await join(lastSeen);
await sleep(seconds * 200);

const sent = Math.max(...fans.map((f) => f.seqs.at(-1) ?? from));
for (const [i, f] of fans.entries()) {
  if (!gapless(f.seqs, from)) problems.push(`fan ${i} has a gap or duplicate: ${f.seqs}`);
  if ((f.seqs.at(-1) ?? from) < sent - 1) problems.push(`fan ${i} stopped at ${f.seqs.at(-1)}, others reached ${sent}`);
}
if (!gapless(returned.seqs, lastSeen) || returned.seqs.length === 0) {
  problems.push(`the returning fan left at ${lastSeen} and got ${returned.seqs}`);
}

const delays = fans.flatMap((f) => f.delays).sort((a, b) => a - b);
const pct = (p: number) => delays[Math.min(delays.length - 1, Math.floor(delays.length * p))];
const gaps = fans[0]!.at.slice(1).map((t, i) => t - fans[0]!.at[i]!);
if (!delays.length) problems.push('no balls arrived');
if (delays.at(-1)! > 1000) problems.push(`slowest delivery took ${delays.at(-1)}ms (relies on both clocks being right)`);
if (Math.max(...gaps) > 3000) problems.push(`${Math.round(Math.max(...gaps))}ms passed between two balls`);

const joining = fans.map((f) => f.joining).sort((a, b) => a - b);
console.log(`connecting took: median ${Math.round(joining[Math.floor(fanCount / 2)]!)}ms, worst ${Math.round(joining.at(-1)!)}ms`);
console.log(`balls sent: ${sent - from}, deliveries on time or late: ${delays.length}`);
console.log(`delay from bowled to received: median ${pct(0.5)}ms, p95 ${pct(0.95)}ms, worst ${delays.at(-1)}ms`);
console.log(`longest wait between balls: ${Math.round(Math.max(...gaps))}ms`);
console.log(`returning fan: left at ${lastSeen}, received ${returned.seqs[0]} to ${returned.seqs.at(-1)}`);
for (const f of [...fans, returned]) f.ws.close();
console.log(problems.length ? `FAILED\n- ${problems.join('\n- ')}` : 'PASSED');
process.exit(problems.length ? 1 : 0);
