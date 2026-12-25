// Runs in GitHub Actions on a schedule that asks for five minutes and gets hours (.github/workflows/status.yml).
// Checks each region's node once, folds the result into status.json, writes
// it back. The workflow commits that file to the `status-data` branch and
// /status reads it from raw.githubusercontent.com.
//
// Targets come from src/data/locations.json, the same pingUrl the browser
// check uses. Those IPs are already in the status page source, so keeping
// them out of the repo was buying nothing. Node refusing 443 counts as up,
// same as lib/ping.ts: the box answered, it just has no web server. Only a
// timeout counts as down.
//
// Usage: node scripts/status-check.mjs <path/to/status.json>

import net from "node:net";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const FILE = process.argv[2] ?? "status.json";
const DAYS_KEPT = 90;
const TIMEOUT_MS = 3000;

const here = dirname(fileURLToPath(import.meta.url));
const locations = JSON.parse(readFileSync(join(here, "..", "src", "data", "locations.json"), "utf8"));

const targets = locations
  .filter((r) => r.pingUrl)
  .map((r) => {
    const { hostname, port } = new URL(r.pingUrl);
    return { id: r.slug, host: hostname, port: Number(port) || 443 };
  });

// refused is an answer. a timeout is the only thing we call down.
function probe({ host, port }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const sock = net.connect({ host, port });
    const done = (up) => {
      sock.destroy();
      resolve({ up, ms: up ? Date.now() - started : null });
    };
    sock.setTimeout(TIMEOUT_MS, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", (err) => done(err.code === "ECONNREFUSED"));
  });
}

// one retry before calling it down. a single dropped SYN from a runner
// isn't an outage.
async function check(target) {
  const first = await probe(target);
  return first.up ? first : probe(target);
}

// schema 2 is this collector. anything else on the status-data branch is the
// old job's output (Oct to Nov, different targets). throw it away once rather
// than let it count toward the 30-day number.
const SCHEMA = 2;

function load() {
  const fresh = { schema: SCHEMA, updated: null, targets: {}, outages: [] };
  if (!existsSync(FILE)) return fresh;
  const old = JSON.parse(readFileSync(FILE, "utf8"));
  return old.schema === SCHEMA ? old : fresh;
}

function fold(state, id, result, now) {
  const day = now.toISOString().slice(0, 10);
  const t = (state.targets[id] ??= { days: {}, current: null });
  const bucket = (t.days[day] ??= [0, 0]); // [up checks, total checks]
  bucket[1] += 1;
  if (result.up) bucket[0] += 1;

  const wasUp = t.current?.up ?? true;
  t.current = { up: result.up, ms: result.ms, at: now.toISOString() };

  // an outage is a run of failed checks: open on the first failure, close
  // on the first success after it
  if (!result.up && wasUp) state.outages.push({ id, start: now.toISOString(), end: null });
  if (result.up && !wasUp) {
    const open = state.outages.findLast((o) => o.id === id && o.end === null);
    if (open) open.end = now.toISOString();
  }

  const cutoff = new Date(now.getTime() - DAYS_KEPT * 864e5).toISOString().slice(0, 10);
  for (const d of Object.keys(t.days)) if (d < cutoff) delete t.days[d];
}

const state = load();
state.targets ??= {};
state.outages ??= [];
const now = new Date();
const results = await Promise.all(targets.map(check));
targets.forEach((t, i) => fold(state, t.id, results[i], now));

const cutoff = new Date(now.getTime() - DAYS_KEPT * 864e5).toISOString();
state.outages = state.outages.filter((o) => o.end === null || o.end >= cutoff);
state.updated = now.toISOString();

writeFileSync(FILE, JSON.stringify(state) + "\n");
// ids and up/down only. the workflow log is public too, so no hosts
console.log(targets.map((t, i) => `${t.id}: ${results[i].up ? "up" : "DOWN"}`).join(", "));
