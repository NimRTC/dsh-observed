// Run-scoped host pin.
//
// The host half of a scan is the @deepseek-ai/* packages installed from npm at
// the range a plugin declared. Those ranges float, and npm resolves them fresh
// in every scan process. Measured 2026-12-28: thirteen rows changed verdict
// between the 2026-12-29 and 2026-12-30 scans on byte-identical tarballs --
// @lukstei/dsh-session-handoff@0.3.0-rc.4.2 went from "no export named
// SessionLogOffset" to loading L0+L1+L2 -- because npm published a new 0.2.x
// host build in between. The row then measures the host's release calendar, not
// the plugin, and the same drift is what hard-failed the 2026-12-30 repro gate
// (two scans half an hour apart resolved different hosts).
//
// So when DSH_OBSERVED_HOST_LOCK points at a file, the first process that needs
// `@deepseek-ai/x` at some range resolves it once, appends `name@version` to the
// lock, and every later process in the same run -- including the second half of
// the double-run repro -- reuses that exact version. "Same host" becomes a fact
// about the run instead of an assumption about the clock.
//
// One host per run is the point, not a limitation: a real host is one set of
// versions. If a later plugin asks for a range the pinned version does not
// satisfy, the row records the range it asked for (host_pin.ranges) so the
// mismatch is visible instead of silently re-resolving.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const HOST_SCOPE = '@deepseek-ai/';

export function isHostPackage(name) {
  return typeof name === 'string' && name.startsWith(HOST_SCOPE);
}

export function hostLockPath() {
  return process.env.DSH_OBSERVED_HOST_LOCK || null;
}

/** Split `name@range` on the last '@' that is not the scope marker. */
export function splitSpec(spec) {
  if (typeof spec !== 'string' || !spec) return { name: null, range: null };
  const at = spec.lastIndexOf('@');
  if (at <= 0) return { name: spec, range: '' };
  return { name: spec.slice(0, at), range: spec.slice(at + 1) };
}

function numericParts(v) {
  return String(v).split('-')[0].split('.').map((x) => Number(x) || 0);
}

/** Plain semver-ish compare: numeric triple, prerelease sorts before release. */
export function compareVersions(a, b) {
  const pa = numericParts(a); const pb = numericParts(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  const pre = (v) => String(v).includes('-');
  if (pre(a) !== pre(b)) return pre(a) ? -1 : 1;
  return String(a).localeCompare(String(b));
}

export function digestOf(packages = {}) {
  const keys = Object.keys(packages).sort();
  return createHash('sha256').update(keys.map((k) => `${k}@${packages[k]}`).join('\n')).digest('hex');
}

/**
 * Read the lock. The first line that mentions a name wins, so a re-appended
 * entry can never change what the run used.
 * @returns {{packages: Record<string,string>, ranges: Record<string,string>, digest: string|null, entries: object[]}}
 */
export function readHostLock(file = hostLockPath()) {
  const packages = {}; const ranges = {}; const entries = [];
  if (!file || !fs.existsSync(file)) return { packages, ranges, digest: null, entries };
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { packages, ranges, digest: null, entries }; }
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let e;
    try { e = JSON.parse(t); } catch { continue; }
    if (!e || !e.name || !e.version) continue;
    entries.push(e);
    if (!packages[e.name]) { packages[e.name] = e.version; ranges[e.name] = e.range ?? ''; }
  }
  return { packages, ranges, digest: Object.keys(packages).length ? digestOf(packages) : null, entries };
}

function resolveFromRegistry(name, range, timeoutMs = 60_000) {
  const spec = range ? `${name}@${range}` : name;
  const r = spawnSync('npm', ['view', spec, 'version', '--json'], { encoding: 'utf8', timeout: timeoutMs });
  if (r.status !== 0) return null;
  let parsed;
  try { parsed = JSON.parse(r.stdout || 'null'); } catch { return null; }
  const list = (Array.isArray(parsed) ? parsed : [parsed]).filter((v) => typeof v === 'string' && v);
  if (!list.length) return null;
  return list.sort(compareVersions)[list.length - 1];
}

/**
 * Pin one spec against the run lock.
 * @param {string} spec `name@range` (a plugin's declared/peer range)
 * @param {{file?:string|null, resolve?:Function}} [opts]
 * @returns {{spec:string, name:string, version:string|null, pinned:boolean, range:string|null}}
 *   `pinned:false` means no lock file was configured, or the name is not a host
 *   package, or npm could not resolve it — the original spec comes back untouched.
 */
export function pinHostSpec(spec, opts = {}) {
  const file = opts.file !== undefined ? opts.file : hostLockPath();
  const { name, range } = splitSpec(spec);
  const unpinned = { spec, name, version: null, pinned: false, range };
  if (!file || !name || !isHostPackage(name)) return unpinned;
  const resolve = opts.resolve || resolveFromRegistry;
  const before = readHostLock(file);
  if (before.packages[name]) return { spec: `${name}@${before.packages[name]}`, name, version: before.packages[name], pinned: true, range };

  const version = resolve(name, range);
  if (!version) return unpinned;
  const entry = { name, range: range ?? '', version, pinned_at: new Date().toISOString(), by_pid: process.pid };
  try { fs.appendFileSync(file, `${JSON.stringify(entry)}\n`); } catch { return { spec: `${name}@${version}`, name, version, pinned: false, range }; }

  // Re-read: a concurrent scan process may have pinned the same name first.
  const after = readHostLock(file);
  const winner = after.packages[name] || version;
  return { spec: `${name}@${winner}`, name, version: winner, pinned: true, range };
}

/**
 * Concatenate host_pin blocks from several rows into one run-level record.
 * Used by the dataset builder to write data/<date>/host.json.
 */
export function mergeHostPins(pins = []) {
  const packages = {}; const ranges = {}; const asked = [];
  for (const p of pins) {
    if (!p || typeof p !== 'object') continue;
    for (const [n, v] of Object.entries(p.packages || {})) if (!packages[n]) packages[n] = v;
    for (const [n, r] of Object.entries(p.ranges || {})) if (ranges[n] === undefined) ranges[n] = r;
    for (const [n, r] of Object.entries(p.asked || {})) asked.push({ name: n, range: r });
  }
  return { packages, ranges, asked, digest: Object.keys(packages).length ? digestOf(packages) : null };
}
