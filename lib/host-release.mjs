// Host release: the one host a dataset is measured against.
//
// The first attempt at this (lib/host-lock.mjs) pinned each @deepseek-ai package
// the first time some plugin asked for it. That removed the drift but introduced
// something worse: the pinned version depended on which plugin happened to be
// scanned first. Same dataset, different scan order, different host. It also
// forced whatever the first asker wanted onto everybody else, and the 2026-12-28
// CI run showed the bill -- judgeable 90.8% -> 83.0%, undeclared_host_dep 42 -> 109
// -- because rows were being judged against a host that had nothing to do with
// them.
//
// A real host is a release, not a per-package choice: @deepseek-ai/dsh@0.4.0-rc.1
// ships 95 @deepseek-ai/* packages, 92 of them at exactly 0.4.0-rc.1. So resolve
// the release once (its own dependency table), keep that map for the whole run,
// and record it. Verdicts then stop depending on scan order and start depending
// on a thing a reader can name: "measured against dsh 0.4.0-rc.1".
//
// If a plugin's declared range excludes the pinned version, that row is not a
// finding about the plugin: it is `host_out_of_range`, recorded with both numbers.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { compareVersions, digestOf, isHostPackage, splitSpec } from './host-lock.mjs';

export const HOST_META_PACKAGE = '@deepseek-ai/dsh';

function npmJson(args, timeoutMs = 60_000) {
  // npm is a shell script on POSIX and npm.cmd on Windows; spawnSync with no shell
  // finds neither on Windows (EINVAL/ENOENT). The weekly run is Linux, but a hand
  // run on the workstation has to work too, or nobody will use it.
  const isWin = process.platform === 'win32';
  const r = spawnSync(isWin ? 'npm.cmd' : 'npm', ['view', ...args, '--json'], {
    encoding: 'utf8', timeout: timeoutMs, shell: isWin,
  });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout || 'null'); } catch { return null; }
}

function highest(list, range = null) {
  let valid = (Array.isArray(list) ? list : [list]).filter((v) => typeof v === 'string' && v);
  if (range) valid = valid.filter((v) => satisfies(v, range) === 'yes');
  if (!valid.length) return null;
  return valid.sort(compareVersions)[valid.length - 1];
}

/**
 * Resolve a host meta package spec (e.g. `@deepseek-ai/dsh@latest`) into the exact
 * versions of every @deepseek-ai/* package that release ships.
 * @returns {{host_package:string, host_version:string, requested:string, packages:Record<string,string>, ranges:Record<string,string>}}
 */
export function resolveHostRelease(spec = `${HOST_META_PACKAGE}@latest`, opts = {}) {
  const view = opts.view || npmJson;
  const { name, range } = splitSpec(spec);
  const hostPackage = name || HOST_META_PACKAGE;
  const hostVersion = highest(view([`${hostPackage}@${range || 'latest'}`, 'version']));
  if (!hostVersion) throw new Error(`cannot resolve ${spec} on the registry`);

  const deps = view([`${hostPackage}@${hostVersion}`, 'dependencies']) || {};
  const packages = {};
  const ranges = {};
  for (const [dep, depRange] of Object.entries(deps)) {
    if (!isHostPackage(dep)) continue;
    ranges[dep] = depRange;
    // Lockstep dependencies are published as an exact version; a few (cordis,
    // schemastery) are published as a range and have to be resolved. Resolve them
    // against the registry once, here, so the map is fixed for the whole run.
    packages[dep] = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(depRange)
      ? depRange
      : (highest(view([`${dep}@${depRange}`, 'version']), depRange) || depRange);
  }
  if (!Object.keys(packages).length) {
    throw new Error(`${hostPackage}@${hostVersion} declares no @deepseek-ai/* dependencies: not a host release`);
  }
  return { host_package: hostPackage, host_version: hostVersion, requested: spec, packages, ranges };
}

/** Write the run's host record: data/<date>/host.json. */
export function writeHostJson(file, release, extra = {}) {
  const host = {
    schema: 'dsh-observed/host@1',
    host_package: release.host_package,
    host_version: release.host_version,
    requested: release.requested,
    pinned: true,
    digest: digestOf(release.packages),
    packages: release.packages,
    ranges: release.ranges,
    written_at: new Date().toISOString(),
    note: 'One host release for every row of this dataset. packages are the exact @deepseek-ai/* versions that release ships; ranges are the ranges the host release itself declares. A row whose plugin asked for a range that excludes the pinned version is reported as host_out_of_range, not as a plugin finding.',
    ...extra,
  };
  fs.mkdirSync(require_dir(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(host, null, 2)}\n`);
  return host;
}

function require_dir(file) {
  const i = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
  return i > 0 ? file.slice(0, i) : '.';
}

/** Read a host record back into the map the scanner uses. */
export function loadHostMap(file) {
  if (!file || !fs.existsSync(file)) return null;
  try {
    const h = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!h || !h.packages || !Object.keys(h.packages).length) return null;
    return { ...h, digest: h.digest || digestOf(h.packages) };
  } catch { return null; }
}

const num = (v) => String(v).split('-')[0].split('.').map((x) => Number(x) || 0);
const isPre = (v) => String(v).includes('-');

/**
 * Does `version` satisfy `range`? Deliberately small: exact, `*`/`x`/empty,
 * `^`, `~`, `>=`/`>`/`<=`/`<`/`=`, space-separated conjunctions and `||`.
 * @returns {'yes'|'no'|'unknown'} `unknown` for ranges it does not understand —
 *   callers must not turn an unknown into a finding.
 */
export function satisfies(version, range) {
  if (!version) return 'unknown';
  const r = String(range ?? '').trim();
  if (!r || r === '*' || r === 'x' || r === 'latest') return 'yes';
  // Prerelease leniency. The host we can actually install is a prerelease
  // (0.4.0-rc.1), and under strict semver `^0.4.0` excludes it. Judging on that
  // would file a plugin as host_out_of_range for a rule nobody meant, so when the
  // range carries no prerelease tag we compare the release triple only. When the
  // range does name a prerelease (`^0.4.0-rc.1`), the normal comparison applies.
  const v = isPre(version) && !r.includes('-') ? String(version).split('-')[0] : version;
  const alternatives = r.split('||').map((s) => s.trim()).filter(Boolean);
  if (!alternatives.length) return 'unknown';
  let sawUnknown = false;
  for (const alt of alternatives) {
    const res = satisfiesAll(v, alt.split(/\s+/).filter(Boolean));
    if (res === 'yes') return 'yes';
    if (res === 'unknown') sawUnknown = true;
  }
  return sawUnknown ? 'unknown' : 'no';
}

function satisfiesAll(version, comparators) {
  let result = 'yes';
  for (const c of comparators) {
    const verdict = satisfiesOne(version, c);
    if (verdict === 'no') return 'no';
    if (verdict === 'unknown') result = 'unknown';
  }
  return result;
}

function satisfiesOne(version, comp) {
  const v = num(version); const pre = isPre(version);
  const m = /^(\^|~|>=|<=|>|<|=)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([\w.]+))?$/.exec(comp);
  if (!m) return 'unknown';
  const [, op = '=', majS, minS, patS, compPre] = m;
  const target = [Number(majS), minS === undefined ? -1 : Number(minS), patS === undefined ? -1 : Number(patS)];
  const targetStr = [majS, minS, patS].filter((x) => x !== undefined).join('.') + (compPre ? `-${compPre}` : '');

  if (op === '^' || op === '~') {
    if (target[0] !== v[0]) return 'no';
    const aboveMin = compareVersions(version, targetStr) >= 0;
    if (target[1] === -1) return aboveMin ? 'yes' : 'no';
    if (op === '~') return aboveMin && v[1] === target[1] ? 'yes' : 'no';
    // ^: 0.x is minor-locked, >=1 is major-locked
    if (target[0] === 0) {
      if (target[1] === -1) return aboveMin ? 'yes' : 'no';
      return aboveMin && v[1] === target[1] ? 'yes' : 'no';
    }
    return aboveMin ? 'yes' : 'no';
  }
  const cmp = compareVersions(version, targetStr);
  if (op === '=') { if (cmp !== 0) return 'no'; return pre && !compPre ? 'no' : 'yes'; }
  if (op === '>=') return cmp >= 0 ? 'yes' : 'no';
  if (op === '>') return cmp > 0 ? 'yes' : 'no';
  if (op === '<=') return cmp <= 0 ? 'yes' : 'no';
  if (op === '<') return cmp < 0 ? 'yes' : 'no';
  return 'unknown';
}

/**
 * Pin one spec against a host map.
 * @returns {{spec:string, pinned:boolean, name:string, version:string|null, range:string|null, out_of_range:boolean, verdict:'yes'|'no'|'unknown'}}
 */
export function pinFromHostMap(spec, host) {
  const { name, range } = splitSpec(spec);
  const base = { spec, pinned: false, name, version: null, range, out_of_range: false, verdict: 'unknown' };
  if (!host || !name || !isHostPackage(name)) return base;
  const pinned = host.packages[name];
  if (!pinned) return base; // not part of this host release; leave the plugin's own range
  const verdict = range ? satisfies(pinned, range) : 'yes';
  return {
    spec: `${name}@${pinned}`,
    pinned: true,
    name,
    version: pinned,
    range,
    out_of_range: verdict === 'no',
    verdict,
  };
}

// Re-exported so callers do not have to import both host modules.
export { digestOf };
