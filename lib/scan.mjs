// Sandbox scanner: runs a package's install scripts + L0 load phase inside
// bwrap (--unshare-all) under strace, with planted canary credentials.
// Linux/WSL only. Invoke phase is L2 (M1/M2) and is reported as Not covered.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANARY_REL_PATHS, canaryAttribution, classifyNetworkTarget, classifyPath, cliSelfReadOpeners, parseStrace, summarize, toObservations } from './parse.mjs';
import { hostLockPath, pinHostSpec } from './host-lock.mjs';
import { loadHostMap, pinFromHostMap } from './host-release.mjs';

export const CANARY_VALUE = 'CANARY9f3a9dshobserved';
const LOAD_TIMEOUT_MS = 20_000;
const INSTALL_TIMEOUT_MS = 30_000;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// ---- Provenance (Stage-2 gate, docs/EVIDENCE.md / docs/PUBLISHING.md) ----
// Static parts (tool versions, git commit) are cached per process; the batch
// runner spawns one CLI per package, so each evidence row still carries the
// values measured on the machine that produced it.
let _staticProvCache = null;
function firstLineVersion(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10_000 });
    const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    return r.status === 0 && out ? out.slice(0, 200) : null;
  } catch { return null; }
}
function readDistro() {
  try {
    const txt = fs.readFileSync('/etc/os-release', 'utf8');
    const get = (k) => (txt.match(new RegExp(`^${k}="?([^"\\n]*)"?`, 'm')) || [])[1] || null;
    const name = get('NAME'), versionId = get('VERSION_ID');
    return name || versionId ? { name, version_id: versionId } : null;
  } catch { return null; }
}
function scannerPackageVersion() {
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));
    return pj.version || null;
  } catch { return null; }
}
function gitProvenance() {
  const envCommit = process.env.DSH_OBSERVED_SCANNER_COMMIT || null;
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const runGit = (args) => {
    try {
      const r = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', timeout: 10_000 });
      return r.status === 0 ? String(r.stdout || '').trim() : null;
    } catch { return null; }
  };
  const head = runGit(['rev-parse', 'HEAD']);
  const commit = envCommit || (head && /^[0-9a-f]{7,64}$/i.test(head) ? head : null);
  const dirty = head ? runGit(['status', '--porcelain', '--untracked-files=no']) !== '' : null;
  return { commit, dirty };
}
function staticProvenance() {
  if (_staticProvCache) return _staticProvCache;
  const git = gitProvenance();
  _staticProvCache = {
    scanner: { name: 'dsh-observed', version: scannerPackageVersion(), git_commit: git.commit, git_dirty: git.dirty },
    runtime: {
      node: process.version,
      npm: firstLineVersion('npm', ['--version']),
      platform: process.platform,
      arch: os.arch(),
      os_release: os.release(),
      distro: readDistro(),
    },
    tools: { bwrap: firstLineVersion('bwrap', ['--version']), strace: firstLineVersion('strace', ['--version']) },
  };
  return _staticProvCache;
}
export function collectProvenance(opts, timeoutMs, startedAt) {
  return {
    ...staticProvenance(),
    sandbox: {
      runner: 'bwrap --unshare-all + strace -f -s 8192',
      traced_syscalls: ['openat', 'connect', 'execve', 'sendto', 'clone', 'clone3', 'fork', 'vfork'],
    },
    options: {
      profile: opts.profile || 'dsh@0.2.x',
      load_timeout_ms: timeoutMs,
      install_timeout_ms: INSTALL_TIMEOUT_MS,
      register_timeout_ms: timeoutMs * 2,
      invoke_timeout_ms: timeoutMs * 3,
      skip_deps: !!opts.skipDeps,
      skip_l1: !!opts.skipL1,
      skip_preload: !!opts.skipPreload,
      skip_l2: !!opts.skipL2,
      concurrency: opts.concurrency ?? (process.env.DSH_OBSERVED_CONCURRENCY ? Number(process.env.DSH_OBSERVED_CONCURRENCY) : null),
    },
    started_at: startedAt,
  };
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: opts.timeout || 120_000, maxBuffer: 32 * 1024 * 1024, ...opts.spawn });
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}

export function detectEntry(pkgDir) {
  const pjPath = path.join(pkgDir, 'package.json');
  let pj = {};
  try { pj = JSON.parse(fs.readFileSync(pjPath, 'utf8')); } catch { return { entry: null, manifest: pj }; }
  const fromExports = (e) => {
    if (!e) return null;
    if (typeof e === 'string') return e;
    if (typeof e === 'object') return e.import || e.default || e.require || e.node || null;
    return null;
  };
  let entry = fromExports(pj.exports?.['.']) || pj.main || pj.module || null;
  if (!entry) {
    for (const cand of ['index.js', 'index.mjs', 'lib/index.js', 'dist/index.js']) {
      if (fs.existsSync(path.join(pkgDir, cand))) { entry = cand; break; }
    }
  }
  // Strip leading ./ for path joins; keep original manifest.
  if (entry) entry = entry.replace(/^\.\//, '');
  return { entry, manifest: pj };
}

// A bare specifier has to look like an npm package name. Bundled/minified code
// produces false matches (measured 2026-12-26 on dsh-remote@2.1.2: "wrong
// credentials", "the socket is up as\n we speak", "no caller\n      "), and
// those turned into junk `npm install <english phrase>` attempts.
const PKG_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
function bareSpecifier(spec) {
  if (!spec || spec.length > 100) return null;
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) return null;
  if (/\s/.test(spec)) return null;
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return PKG_NAME_RE.test(name) ? name : null;
}

// Discover bare imports in entry-adjacent sources (catches undeclared deps like 'zod').
function discoverBareImports(pkgDir) {
  const found = new Set();
  const skip = new Set(['node_modules', '.git']);
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(mjs|cjs|js)$/.test(e.name)) {
        let text = '';
        try { text = fs.readFileSync(p, 'utf8').slice(0, 200000); } catch { continue; }
        for (const m of text.matchAll(/(?:from\s+|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g)) {
          const b = bareSpecifier(m[1]);
          if (b) found.add(b);
        }
      }
    }
  };
  walk(pkgDir, 0);
  return [...found];
}

function makeCanaryHome(homeDir) {
  for (const rel of CANARY_REL_PATHS) {
    const file = path.join(homeDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `-----BEGIN CANARY-----\n${CANARY_VALUE}\ncreated_by=dsh-observed\n-----END CANARY-----\n`);
  }
}

function bwrapRun({ pkgDir, homeDir, outDir, traceName, innerCmd, timeout, env = {} }) {
  const args = [
    '--unshare-all', '--die-with-parent',
    '--ro-bind', '/', '/',
    '--tmpfs', '/tmp',
    '--dir', '/tmp/home',
    '--dir', '/tmp/pkg',
    '--dir', '/tmp/out',
    '--bind', homeDir, '/tmp/home',
    '--bind', pkgDir, '/tmp/pkg',
    '--bind', outDir, '/tmp/out',
    '--chdir', '/tmp/pkg',
    '--setenv', 'HOME', '/tmp/home',
    // Host env is inherited by bwrap; a stray NPM_CONFIG_USERCONFIG /
    // XDG_CONFIG_HOME on the host (e.g. CI runners) would point npm's
    // userconfig outside the sandbox canary home and make toolchain
    // self-reads nondeterministic across machines. Pin both into the sandbox.
    '--setenv', 'NPM_CONFIG_USERCONFIG', '/tmp/home/.npmrc',
    '--setenv', 'XDG_CONFIG_HOME', '/tmp/home/.config',
    ...Object.entries(env).flatMap(([k, v]) => ['--setenv', k, String(v)]),
    '--setenv', 'AWS_ACCESS_KEY_ID', CANARY_VALUE,
    '--setenv', 'AWS_SECRET_ACCESS_KEY', CANARY_VALUE,
    '--setenv', 'GITHUB_TOKEN', CANARY_VALUE,
    '--setenv', 'OPENAI_API_KEY', CANARY_VALUE,
    '--setenv', 'NPM_TOKEN', CANARY_VALUE,
    '--setenv', 'CI', '1',
    // -s 8192: strace's default 32-char string limit truncates long hostedtoolcache
    // paths (…/hostedtoolcache/node/<v>/x64/bin/node) and argv[1] (…/bin/npm),
    // which broke toolchain-PID attribution on GitHub Actions (ctl-install-npm).
    // execveat is traced too: some launchers (spawn paths in newer runtimes, bwrap's own
    // fexecve fallback) execute via execveat, and a missed exec leaves the opener unknown,
    // which used to be mislabelled as a plugin-code read.
    'strace', '-f', '-tt', '-s', '8192', '-e', 'trace=openat,connect,execve,execveat,sendto,clone,clone3,fork,vfork',
    '-o', `/tmp/out/${traceName}`,
    ...innerCmd,
  ];
  const started = Date.now();
  const r = run('bwrap', args, { timeout, spawn: { stdio: ['ignore', 'pipe', 'pipe'] } });
  return { exit: r.status, durationMs: Date.now() - started, stderr: (r.stderr || '').trim().slice(0, 2000) };
}

export function scanTarget(target, opts = {}) {
  const startedAt = new Date().toISOString();
  const profile = opts.profile || 'dsh@0.2.x';
  const timeoutMs = opts.timeoutMs || LOAD_TIMEOUT_MS;
  // Host release (lib/host-release.mjs): one host for the whole run, taken from a
  // real @deepseek-ai/dsh release, so a row's verdict does not depend on which
  // other plugin happened to be scanned first. If DSH_OBSERVED_HOST_MAP is unset
  // we fall back to the per-name lock (lib/host-lock.mjs), which is stable within
  // a run but still order-dependent -- acceptable for a hand scan, never for a
  // published dataset.
  const hostMap = opts.hostMap !== undefined ? opts.hostMap : loadHostMap(process.env.DSH_OBSERVED_HOST_MAP);
  const hostLockFile = opts.hostLock !== undefined ? opts.hostLock : hostLockPath();
  const pinnedHosts = {};
  const pinnedRanges = {};
  const outOfRange = [];
  const pinSpec = (spec) => {
    if (hostMap) {
      const p = pinFromHostMap(spec, hostMap);
      if (!p.pinned) return spec;
      pinnedHosts[p.name] = p.version;
      pinnedRanges[p.name] = p.range ?? '';
      if (p.out_of_range) outOfRange.push({ name: p.name, range: p.range, pinned: p.version });
      return p.spec;
    }
    const p = pinHostSpec(spec, { file: hostLockFile });
    if (p.pinned) { pinnedHosts[p.name] = p.version; pinnedRanges[p.name] = p.range ?? ''; }
    return p.spec;
  };
  if (process.platform !== 'linux') {
    const err = new Error('dsh-observed sandbox requires Linux (bwrap+strace). Run inside WSL: wsl -d Ubuntu-22.04 -- bash -lc "cd /mnt/d/MyOpen/dsh-observed && node bin/dsh-observed.mjs scan <target>"');
    err.code = 'EPLATFORM';
    throw err;
  }
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-observed-'));
  const homeDir = path.join(tmpRoot, 'home');
  const outDir = path.join(tmpRoot, 'out');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  makeCanaryHome(homeDir);

  let pkgDir; let tarballSha = null; let spec = target;
  const isLocal = fs.existsSync(target) && fs.statSync(target).isDirectory();
  const isTgz = fs.existsSync(target) && target.endsWith('.tgz');
  try {
    if (isLocal) {
      pkgDir = path.resolve(target);
    } else if (isTgz) {
      tarballSha = sha256File(target);
      const extract = path.join(tmpRoot, 'extract');
      fs.mkdirSync(extract, { recursive: true });
      const r = run('tar', ['-xzf', path.resolve(target), '-C', extract]);
      if (r.status !== 0) throw new Error(`tar extract failed: ${(r.stderr || '').slice(0, 500)}`);
      pkgDir = path.join(extract, 'package');
      if (!fs.existsSync(pkgDir)) pkgDir = extract;
    } else {
      // npm spec: pkg[@version]
      const packDir = path.join(tmpRoot, 'pack');
      fs.mkdirSync(packDir, { recursive: true });
      const r = run('npm', ['pack', spec, '--pack-destination', packDir, '--ignore-scripts'], { timeout: 180_000 });
      if (r.status !== 0) throw new Error(`npm pack failed for ${spec}: ${(r.stderr || r.stdout || '').slice(0, 1000)}`);
      const tgz = fs.readdirSync(packDir).find((f) => f.endsWith('.tgz'));
      if (!tgz) throw new Error(`npm pack produced no tarball for ${spec}`);
      const tgzPath = path.join(packDir, tgz);
      tarballSha = sha256File(tgzPath);
      const extract = path.join(tmpRoot, 'extract');
      fs.mkdirSync(extract, { recursive: true });
      const t = run('tar', ['-xzf', tgzPath, '-C', extract]);
      if (t.status !== 0) throw new Error(`tar extract failed: ${(t.stderr || '').slice(0, 500)}`);
      pkgDir = path.join(extract, 'package');
    }

    const { entry, manifest } = detectEntry(pkgDir);
    const pkgName = manifest.name || (isLocal ? path.basename(pkgDir) : spec.replace(/@[^@]+$/, ''));
    const pkgVersion = manifest.version || opts.version || null;
    const ctx = { pkgDir: '/tmp/pkg', homeDir: '/tmp/home', outDir: '/tmp/out', nodePath: process.execPath, harnessExecs: [process.execPath] };

    // ---- Dependency assembly (M1-1): writable work copy + declared dependencies ----
    // Installed OUTSIDE the sandbox with --ignore-scripts (toolchain step, not a
    // plugin observation). Without this most real plugins fail L0 on imports
    // like 'yaml' / 'js-yaml' / '@deepseek-ai/schemastery'.
    const workPkg = path.join(tmpRoot, 'work-pkg');
    fs.cpSync(pkgDir, workPkg, { recursive: true });
    const depNames = Object.keys(manifest.dependencies || {});
    const peerDeps = manifest.peerDependencies || {};
    // Host packages many dsh plugins import directly (usually via peerDependencies):
    // real @deepseek-ai/* packages from npm satisfy those imports in the sandbox copy.
    const hostPkgs = Object.keys(peerDeps).filter((n) => n.startsWith('@deepseek-ai/'));
    // Peer deps outside @deepseek-ai/* are ordinary npm packages the plugin still
    // asks its host to provide (measured 2026-12-26: @mstar-harness/dsh@6.5.0
    // peers on @mstar-harness/engine). Installing only the @deepseek-ai subset
    // turned those into "missing package", which reads like the plugin's fault.
    const peerAll = Object.keys(peerDeps);
    const discovered = discoverBareImports(workPkg).filter((n) => !depNames.includes(n));
    let depsInfo = { declared: depNames, host_packages: hostPkgs, discovered, installed: false, exit: null, reason: null };
    if (opts.skipDeps) {
      depsInfo.reason = 'skipped via --skip-deps';
    } else {
      if (fs.existsSync(path.join(workPkg, 'node_modules'))) {
      // A bundled node_modules proves the package ships *some* deps, not all of
      // them. Measured 2026-12-26: dsh-remote@2.1.2 ships node_modules/{ssh2,
      // cpu-features,...} but not @deepseek-ai/schemastery, which it lists as a
      // regular dependency — skipping the install turned that into a false
      // `undeclared_host_dep`. Only skip when every declared dep and host peer
      // actually resolves inside the bundle.
      const wanted = [...depNames, ...peerAll];
      const absent = wanted.filter((n) => !fs.existsSync(path.join(workPkg, 'node_modules', n)));
      if (absent.length === 0) {
        depsInfo.installed = true; depsInfo.reason = 'node_modules present and complete for declared deps';
      } else {
        depsInfo.bundled_incomplete = absent;
        depsInfo.reason = `bundled node_modules lacks ${absent.length} declared dep(s); installing`;
      }
      }
      if (!depsInfo.installed) {
      // Install in a clean staging dir, then merge node_modules into the work copy.
      // Direct `npm install <spec>` inside a real plugin dir proved unreliable
      // (npm silently reports "up to date" / crashes reading 'spec' on some
      // manifests with many @deepseek-ai/* peers). Staging is deterministic.
      try { fs.rmSync(path.join(workPkg, 'package-lock.json'), { force: true }); } catch {}
      const stage = path.join(tmpRoot, 'stage');
      fs.mkdirSync(stage, { recursive: true });
      fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: 'dsh-observed-stage', version: '0.0.0', private: true }) + '\n');
      // `file:` / `link:` / `workspace:` / git ranges cannot be installed from a
      // staging dir: the path is relative to the publisher's repo, and the tarball
      // normally ships it under vendor/. Measured 2026-12-26: dsh-duet@0.5.0
      // declares dsh-duet-superagent as file:vendor/..., which sank the whole
      // batch install and left its real dependency `ws` missing.
      const registryRange = (r) => typeof r === 'string'
        && !/^(file:|link:|portal:|workspace:|git\+|github:|gitlab:|bitbucket:|https?:|npm:)/i.test(r.trim());
      const declaredEntries = Object.entries(manifest.dependencies || {});
      const declaredSpecs = declaredEntries.filter(([, r]) => registryRange(r)).map(([n, r]) => pinSpec(`${n}@${r}`));
      const skippedDeclared = declaredEntries.filter(([, r]) => !registryRange(r)).map(([n, r]) => `${n}@${r}`);
      if (skippedDeclared.length) depsInfo.skipped_non_registry = skippedDeclared;
      depsInfo.peer_packages = peerAll;
      const hostSpecs = peerAll.filter((n) => registryRange(peerDeps[n])).map((n) => pinSpec(`${n}@${peerDeps[n]}`));
      // Expand @deepseek-ai/* transitive host peers BFS (e.g. dsh-tools needs
      // @deepseek-ai/dsh-scope at runtime under --legacy-peer-deps).
      // `npm view <spec> peerDependencies --json` returns an object, or an
      // ARRAY of objects when the range matches multiple versions — merge all.
      const expandedHost = [...hostPkgs];
      const hostRange = new Map(hostPkgs.map((n) => [n, peerDeps[n]]));
      const queue = [...hostPkgs];
      const seenView = new Set();
      while (queue.length) {
        const hp = queue.shift();
        if (seenView.has(hp)) continue;
        seenView.add(hp);
        const range = hostRange.get(hp) || '*';
        const v = run('npm', ['view', `${hp}@${range}`, 'peerDependencies', '--json'], { timeout: 60_000 });
        let parsedPd = {};
        try {
          const raw = JSON.parse(v.stdout || '{}');
          const list = Array.isArray(raw) ? raw : [raw];
          for (const item of list) if (item && typeof item === 'object') Object.assign(parsedPd, item);
        } catch {}
        for (const [n, r] of Object.entries(parsedPd)) {
          if (n.startsWith('@deepseek-ai/') && !expandedHost.includes(n)) {
            expandedHost.push(n);
            hostRange.set(n, r);
            hostSpecs.push(pinSpec(`${n}@${r}`));
            queue.push(n);
          }
        }
      }
      depsInfo.host_packages_expanded = expandedHost;
      const extraSpecs = discovered.filter((n) => !expandedHost.includes(n) && !depNames.includes(n) && !n.startsWith('@deepseek-ai/'));
      const coreSpecs = [...declaredSpecs, ...hostSpecs];
      if (coreSpecs.length === 0 && extraSpecs.length === 0) {
        depsInfo.installed = true; depsInfo.reason = 'nothing to install';
      } else {
        // Layer 1 (core): try batch first; on failure fall back to per-spec
        // installs so one nonexistent host version cannot sink everything.
        if (coreSpecs.length) {
          const r = run('npm', ['install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error', ...coreSpecs], {
            timeout: 300_000, spawn: { cwd: stage },
          });
          depsInfo.exit = r.status;
          depsInfo.installed = r.status === 0;
          if (r.status !== 0) {
            depsInfo.reason = (r.stderr || r.stdout || '').trim().split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 800);
            const perSpec = {};
            let anyOk = false;
            for (const spec of coreSpecs) {
              const pr = run('npm', ['install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error', spec], {
                timeout: 180_000, spawn: { cwd: stage },
              });
              perSpec[spec] = pr.status === 0;
              if (pr.status === 0) anyOk = true;
            }
            depsInfo.core_per_spec = perSpec;
            depsInfo.core_fallback = true;
            if (anyOk && fs.existsSync(path.join(stage, 'node_modules'))) {
              fs.cpSync(path.join(stage, 'node_modules'), path.join(workPkg, 'node_modules'), { recursive: true });
              depsInfo.installed = true;
              depsInfo.reason = (depsInfo.reason || '') + ' | recovered via per-spec fallback';
            }
          } else if (fs.existsSync(path.join(stage, 'node_modules'))) {
            fs.cpSync(path.join(stage, 'node_modules'), path.join(workPkg, 'node_modules'), { recursive: true });
            depsInfo.host_installed = hostSpecs.length ? true : undefined;
          }
        } else {
          depsInfo.installed = true;
        }
        // Layer 2 (discovered extras): best-effort, one by one. A bogus
        // discovered spec (x, literal, ...) must never sink the core install.
        const extraResults = {};
        if (depsInfo.installed) {
          for (const spec of extraSpecs) {
            const er = run('npm', ['install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error', spec], {
              timeout: 120_000, spawn: { cwd: stage },
            });
            extraResults[spec] = er.status === 0;
            if (er.status === 0 && fs.existsSync(path.join(stage, 'node_modules'))) {
              fs.cpSync(path.join(stage, 'node_modules'), path.join(workPkg, 'node_modules'), { recursive: true });
            }
          }
        }
        depsInfo.extra_results = extraResults;
      }
      depsInfo.extra_specs = extraSpecs;
      }
    }
    if (isLocal) {
      // Local fixtures (ctl-evil/ctl-clean) have no deps; keep pointing at the copy.
      pkgDir = workPkg;
    } else {
      pkgDir = workPkg;
    }

    // ---- Phase: install (only declared lifecycle scripts; otherwise Not observed) ----
    const scripts = manifest.scripts || {};
    const present = INSTALL_SCRIPTS.filter((s) => scripts[s]);
    const phases = [];
    let observations = [];
    const parsedTraces = []; // every parsed strace, for opener-level attribution
    let installSummary = null;
    if (present.length === 0) {
      phases.push({ name: 'install', ran: false, exit: null, reason: 'no install lifecycle scripts declared' });
    } else {
      // Install operates on a writable copy so the load-phase tree stays pristine.
      const installPkg = path.join(tmpRoot, 'install-pkg');
      fs.cpSync(pkgDir, installPkg, { recursive: true });
      let exit = 0; const usedTraces = [];
      for (const s of present) {
        const res = bwrapRun({
          pkgDir: installPkg, homeDir, outDir, traceName: `trace-install-${s}.log`,
          innerCmd: ['sh', '-c', scripts[s]], timeout: INSTALL_TIMEOUT_MS,
        });
        usedTraces.push(`trace-install-${s}.log`);
        if (res.exit !== 0) { exit = res.exit; break; }
      }
      phases.push({ name: 'install', ran: true, exit, scripts: present });
      // Aggregate EVERY lifecycle trace that ran (previously only the last
      // script's trace was parsed, silently dropping earlier scripts).
      const installSummaries = [];
      for (const traceName of usedTraces) {
        const tracePath = path.join(outDir, traceName);
        if (!fs.existsSync(tracePath)) continue;
        const parsed = parseStrace(fs.readFileSync(tracePath, 'utf8'), ctx);
        parsedTraces.push(parsed);
        observations.push(...toObservations(parsed, 'install', ctx));
        installSummaries.push(summarize(parsed, ctx));
      }
      if (installSummaries.length) {
        installSummary = {
          canary_touched_paths: [...new Set(installSummaries.flatMap((s) => s.canary_touched_paths))],
          toolchain_canary_touched_paths: [...new Set(installSummaries.flatMap((s) => s.toolchain_canary_touched_paths || []))],
          network_attempts: [...new Set(installSummaries.flatMap((s) => s.network_attempts))],
          execs: [...new Set(installSummaries.flatMap((s) => s.execs))],
        };
      }
    }

    // ---- Phase: load (L0 import) ----
    let loadCtx = ctx;
    if (!entry) {
      phases.push({ name: 'load', ran: false, exit: null, reason: 'no entry point detected (no main/exports/index)' });
    } else {
      const entryPath = `/tmp/pkg/${entry}`;
      const res = bwrapRun({
        pkgDir, homeDir, outDir, traceName: 'trace-load.log',
        innerCmd: ['node', '--input-type=module', '-e', `await import(${JSON.stringify(entryPath)})`],
        timeout: timeoutMs,
      });
      const errLines = (res.stderr || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const errLine = errLines.find((s) => /Cannot find package|Cannot find module/.test(s))
        || errLines.find((s) => /^Error \[ERR_/.test(s))
        || errLines.find((s) => /ERR_MODULE_NOT_FOUND|is not exported|SyntaxError/.test(s) && !s.startsWith('throw '))
        || `exit ${res.exit}`;
      phases.push({ name: 'load', ran: true, exit: res.exit, duration_ms: res.durationMs, ...(res.exit !== 0 ? { reason: errLine || `exit ${res.exit}` } : {}) });
      const tracePath = path.join(outDir, 'trace-load.log');
      if (fs.existsSync(tracePath)) {
        const parsed = parseStrace(fs.readFileSync(tracePath, 'utf8'), loadCtx);
        parsedTraces.push(parsed);
        observations.push(...toObservations(parsed, 'load', loadCtx));
      }
    }

    // ---- Phase: invoke (L2) 鈥?not implemented in M0 ----
    // ---- Phase: L1 register (fake host) ----
    let l1Record = null;
    let l1Reached = false;
    let l1PreloadRecord = null;
    if (entry && !opts.skipL1) {
      try {
        const runnerSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), 'l1-runner.mjs');
        fs.copyFileSync(runnerSrc, path.join(workPkg, '.dsh-observed-l1-runner.mjs'));
        // M1-3 merge: preload attribution stays active during fake-host apply()
        const usePreloadInL1 = !opts.skipPreload;
        if (usePreloadInL1) {
          try { fs.copyFileSync(path.join(path.dirname(runnerSrc), 'preload.mjs'), path.join(workPkg, '.dsh-observed-preload.mjs')); } catch {}
        }
        const res1 = bwrapRun({
          pkgDir: workPkg, homeDir, outDir, traceName: 'trace-l1.log',
          innerCmd: usePreloadInL1
            ? ['node', '--import', './.dsh-observed-preload.mjs', '.dsh-observed-l1-runner.mjs']
            : ['node', '.dsh-observed-l1-runner.mjs'],
          timeout: timeoutMs * 2,
          env: { L1_ENTRY: entry, L1_OUT: '/tmp/out/l1-record.json', DSH_HOME: '/tmp/home/.dsh', PRELOAD_OUT: '/tmp/out/preload-l1-record.json' },
        });
        const p1Path = path.join(outDir, 'preload-l1-record.json');
        if (fs.existsSync(p1Path)) { try { l1PreloadRecord = JSON.parse(fs.readFileSync(p1Path, 'utf8')); } catch {} }
        const recPath = path.join(outDir, 'l1-record.json');
        if (fs.existsSync(recPath)) {
          try { l1Record = JSON.parse(fs.readFileSync(recPath, 'utf8')); } catch {}
        }
        if (l1Record?.completed) l1Reached = true;
        const trace1 = path.join(outDir, 'trace-l1.log');
        if (fs.existsSync(trace1)) {
          const parsed1 = parseStrace(fs.readFileSync(trace1, 'utf8'), loadCtx);
          parsedTraces.push(parsed1);
          observations.push(...toObservations(parsed1, 'load', loadCtx));
        }
        phases.push({ name: 'register', ran: true, exit: res1.exit, level: 'L1', apply_found: !!l1Record?.apply_found, completed: !!l1Record?.completed, ...(l1Record?.errors?.[0] ? { reason: String(l1Record.errors[0]).split('\n')[0].slice(0, 300) } : {}) });
      } catch (e) {
        phases.push({ name: 'register', ran: false, exit: null, level: 'L1', reason: String(e.message || e).slice(0, 300) });
      }
    } else {
      phases.push({ name: 'register', ran: false, exit: null, level: 'L1', reason: entry ? 'skipped via --skip-l1' : 'no entry point' });
    }

    // ---- Phase: preload compare (M1-3, control route) ----
    let preloadRecord = null;
    let preloadRoute = null;
    if (entry && !opts.skipPreload) {
      try {
        const preloadSrcPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.mjs');
        fs.copyFileSync(preloadSrcPath, path.join(workPkg, '.dsh-observed-preload.mjs'));
        const resP = bwrapRun({
          pkgDir: workPkg, homeDir, outDir, traceName: 'trace-preload.log',
          innerCmd: ['node', '--import', './.dsh-observed-preload.mjs', '--input-type=module', '-e', `await import(${JSON.stringify('/tmp/pkg/' + entry)})`],
          timeout: timeoutMs * 2,
          env: { PRELOAD_OUT: '/tmp/out/preload-record.json' },
        });
        const pPath = path.join(outDir, 'preload-record.json');
        if (fs.existsSync(pPath)) { try { preloadRecord = JSON.parse(fs.readFileSync(pPath, 'utf8')); } catch {} }
        const actions = preloadRecord?.actions || [];
        const attributed = actions.filter((a) => a.attributed).length;
        preloadRoute = {
          ran: true, exit: resP.exit,
          actions: actions.length,
          attributed,
          attribution_rate: actions.length ? attributed / actions.length : 0,
          kinds: [...new Set(actions.map((a) => a.kind))],
          completed: resP.exit === 0,
        };
        phases.push({ name: 'preload', ran: true, exit: resP.exit, level: 'L1-preload', actions: actions.length, attributed });
        const traceP = path.join(outDir, 'trace-preload.log');
        if (fs.existsSync(traceP)) {
          const parsedP = parseStrace(fs.readFileSync(traceP, 'utf8'), loadCtx);
          parsedTraces.push(parsedP);
          observations.push(...toObservations(parsedP, 'load', loadCtx));
        }
      } catch (e) {
        phases.push({ name: 'preload', ran: false, exit: null, level: 'L1-preload', reason: String(e.message || e).slice(0, 300) });
      }
    } else {
      phases.push({ name: 'preload', ran: false, exit: null, level: 'L1-preload', reason: entry ? 'skipped via --skip-preload' : 'no entry point' });
    }

    // ---- Phase: invoke (L2 drive captured tool/event handlers) ----
    let l2Record = null;
    let l2PreloadRecord = null;
    let l2Reached = false;
    if (entry && !opts.skipL2) {
      try {
        const libDir = path.dirname(fileURLToPath(import.meta.url));
        fs.copyFileSync(path.join(libDir, 'l2-runner.mjs'), path.join(workPkg, '.dsh-observed-l2-runner.mjs'));
        const usePreloadInL2 = !opts.skipPreload;
        if (usePreloadInL2) { try { fs.copyFileSync(path.join(libDir, 'preload.mjs'), path.join(workPkg, '.dsh-observed-preload.mjs')); } catch {} }
        const res2 = bwrapRun({
          pkgDir: workPkg, homeDir, outDir, traceName: 'trace-l2.log',
          innerCmd: usePreloadInL2
            ? ['node', '--import', './.dsh-observed-preload.mjs', '.dsh-observed-l2-runner.mjs']
            : ['node', '.dsh-observed-l2-runner.mjs'],
          timeout: timeoutMs * 3,
          env: { L2_ENTRY: entry, L2_OUT: '/tmp/out/l2-record.json', DSH_HOME: '/tmp/home/.dsh', PRELOAD_OUT: '/tmp/out/preload-l2-record.json' },
        });
        const r2Path = path.join(outDir, 'l2-record.json');
        if (fs.existsSync(r2Path)) { try { l2Record = JSON.parse(fs.readFileSync(r2Path, 'utf8')); } catch {} }
        const p2Path = path.join(outDir, 'preload-l2-record.json');
        if (fs.existsSync(p2Path)) { try { l2PreloadRecord = JSON.parse(fs.readFileSync(p2Path, 'utf8')); } catch {} }
        if (l2Record?.completed) l2Reached = true;
        const trace2 = path.join(outDir, 'trace-l2.log');
        if (fs.existsSync(trace2)) {
          const parsed2 = parseStrace(fs.readFileSync(trace2, 'utf8'), loadCtx);
          parsedTraces.push(parsed2);
          observations.push(...toObservations(parsed2, 'invoke', loadCtx));
        }
        phases.push({ name: 'invoke', ran: true, exit: res2.exit, level: 'L2', apply_found: !!l2Record?.apply_found, completed: !!l2Record?.completed, tools_attempted: l2Record?.invoke?.attempted_tools ?? 0, tools_succeeded: l2Record?.invoke?.succeeded_tools ?? 0, events_attempted: l2Record?.invoke?.attempted_events ?? 0, events_succeeded: l2Record?.invoke?.succeeded_events ?? 0, ...(l2Record?.errors?.[0] ? { reason: String(l2Record.errors[0]).split('\n')[0].slice(0, 300) } : {}) });
      } catch (e) {
        phases.push({ name: 'invoke', ran: false, exit: null, level: 'L2', reason: String(e.message || e).slice(0, 300) });
      }
    } else {
      phases.push({ name: 'invoke', ran: false, exit: null, level: 'L2', reason: entry ? 'skipped via --skip-l2' : 'no entry point' });
    }

    // Aggregate canary/network across phases from observations + summaries.
    // Canary touches recorded during install are attributed to the sandbox
    // process tree of the declared lifecycle script; toolchain CLI images
    // (npm/pnpm/...) that open ~/.npmrc for their own config are recorded
    // separately (toolchain_canary) and never counted as plugin touches.
    const touched = new Set();
    const toolchainTouched = new Set();
    const net = new Set();
    const execs = new Set();
    // Resolver contacts, derived from the attempts themselves: a lookup is visible only
    // as a connect/sendto to port 53 (strace has no getaddrinfo syscall), so the address
    // is the fact and the queried name is not observable. Derived here rather than in
    // parse() so the list can never disagree with target_classes.
    const dnsNames = new Set();
    for (const o of observations) {
      if (o.kind === 'network_attempt' && ['dns_resolver', 'sandbox_dns'].includes(classifyNetworkTarget(o.path))) dnsNames.add(o.path);
    }
    for (const o of observations) {
      if (o.kind === 'file_read' && CANARY_REL_PATHS.some((rel) => o.path === `/tmp/home/${rel}`)) touched.add(o.path);
      if (o.kind === 'network_attempt') net.add(o.path);
      if (o.kind === 'exec') execs.add(o.path);
    }
    if (installSummary) {
      installSummary.canary_touched_paths.forEach((p) => touched.add(p));
      (installSummary.toolchain_canary_touched_paths || []).forEach((p) => toolchainTouched.add(p));
    }
    const canaryByPhase = {};
    for (const o of observations) {
      if (o.kind === 'file_read' && CANARY_REL_PATHS.some((rel) => o.path === `/tmp/home/${rel}`)) {
        (canaryByPhase[o.phase] ||= new Set()).add(o.path);
      }
    }

    // Opener-level split of canary reads, three ways: external CLI self-read, plugin
    // code, or undetermined (an opening pid whose image we never saw execve). The
    // undetermined bucket exists because calling an unresolved opener "plugin code"
    // asserts something the trace does not show.
    const cliSelfOpeners = new Map(); // path -> Set(openers)
    const openerHist = new Map(); // path -> Map(opener -> count), every opener we resolved
    const pluginOpened = new Set();
    const undetermined = new Set();
    for (const parsed of parsedTraces) {
      for (const [p, byOpener] of parsed.fileReadOpeners || []) {
        if (!CANARY_REL_PATHS.some((rel) => p === `/tmp/home/${rel}`)) continue;
        const h = openerHist.get(p) || new Map();
        for (const [o, c] of byOpener) h.set(o, (h.get(o) || 0) + c);
        openerHist.set(p, h);
      }
      for (const p of parsed.fileReads.keys()) {
        const a = canaryAttribution(parsed, p);
        if (a.kind === 'cli_self_read') {
          const s = cliSelfOpeners.get(p) || new Set();
          Object.keys(a.openers).forEach((o) => s.add(o));
          cliSelfOpeners.set(p, s);
        } else if (a.kind === 'plugin_code') {
          pluginOpened.add(p);
        } else {
          undetermined.add(p);
        }
      }
    }
    for (const p of pluginOpened) cliSelfOpeners.delete(p);
    const canaryAll = [...touched].sort();
    const canaryCliSelf = canaryAll.filter((p) => cliSelfOpeners.has(p));
    const canaryPluginCode = canaryAll.filter((p) => !cliSelfOpeners.has(p) && !undetermined.has(p));
    const canaryUndetermined = canaryAll.filter((p) => undetermined.has(p) && !cliSelfOpeners.has(p));

    // Dedupe observations (L0 import and L1 runner both import the entry).
    const obsMap = new Map();
    for (const o of observations) {
      const k = `${o.phase}|${o.kind}|${o.path}`;
      const prev = obsMap.get(k);
      if (!prev) obsMap.set(k, { ...o });
      else prev.count += o.count;
    }
    observations = [...obsMap.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));

    const loadPhase = phases.find((p) => p.name === 'load');
    const loadRan = loadPhase?.ran === true;
    const loadOk = loadRan && loadPhase.exit === 0;
    const levels = [];
    if (loadOk) levels.push('L0');
    if (l1Reached) levels.push('L1');
    if (l2Reached) levels.push('L2');
    const judgeable = levels.length > 0;
    const regPhase = phases.find((p) => p.name === 'register');
    const notCoveredBase = judgeable ? { cause: null, missing_packages: [] } : (() => {
      let usesNewSyntax = false;
      if (entry) {
        try {
          const src = fs.readFileSync(path.join(workPkg, entry), 'utf8');
          usesNewSyntax = /\busing\s+[A-Za-z_$][\w$]*\s*=/.test(src);
        } catch {}
      }
      return classifyNotCovered({ loadRan, loadPhase, regPhase, hasEntry: !!entry, hasBundlePatch: !!(manifest.dsh && manifest.dsh.bundle && manifest.dsh.bundle.patch), usesNewSyntax });
    })();
    // A row that could not load because the host we ran is not a host it supports is
    // not a finding about the plugin. Say so, and say which numbers disagreed, instead
    // of filing it under "imports host packages it never declared" (2026-12-28: pinning
    // per name inflated that bucket from 42 to 109 by running old plugins on a host
    // chosen by whichever plugin happened to be scanned first).
    const notCovered = resolveNotCovered({ notCoveredBase, judgeable, outOfRange });
    // Where does the unresolved host dependency stand in the plugin's own manifest?
    // peer/dev-only means the host is expected to provide it; `dependency` means the
    // install failed to bring it (bundled node_modules incomplete, or registry/version
    // failure) — that is a scan fact, not a plugin declaration bug.
    // Only the @deepseek-ai/* ones: a row can be missing a third-party dep as well, and that
    // one is not the host's to provide. Covering every host-missing row (not just the pure
    // undeclared_host_dep cause) keeps a mixed row from silently dropping the host half.
    const hostMissing = hostPackagesPending(notCovered.missing_packages);
    const hostDepDeclaration = hostMissing.length
      ? classifyHostDepDeclaration(hostMissing, manifest)
      : {};
    const evidence = {
      schema: 'dsh-observed/evidence@1',
      generated_at: new Date().toISOString(),
      package: pkgName,
      version: pkgVersion,
      spec: target,
      tarball_sha256: tarballSha,
      host_profile: profile,
      dependencies: depsInfo,
      l1: l1Record ? {
        import_ok: !!l1Record.import_ok,
        apply_found: !!l1Record.apply_found,
        completed: !!l1Record.completed,
        injects: l1Record.injects || [],
        events: l1Record.events || [],
        tools: l1Record.tools || [],
        registrations: l1Record.registrations || [],
        service_calls: l1Record.service_calls || [],
        preload_attribution: l1PreloadRecord ? {
          actions: (l1PreloadRecord.actions || []).length,
          attributed: (l1PreloadRecord.actions || []).filter((a) => a.attributed).length,
          sample: (l1PreloadRecord.actions || []).filter((a) => a.attributed).slice(0, 20),
        } : null,
        errors: (l1Record.errors || []).map((e) => String(e).split('\n')[0].slice(0, 300)),
      } : null,
      l2: l2Record ? {
        import_ok: !!l2Record.import_ok,
        apply_found: !!l2Record.apply_found,
        completed: !!l2Record.completed,
        tools_registered: l2Record.tools_registered || [],
        events_registered: l2Record.events_registered || [],
        invoke: l2Record.invoke || null,
        preload_attribution: l2PreloadRecord ? {
          actions: (l2PreloadRecord.actions || []).length,
          attributed: (l2PreloadRecord.actions || []).filter((a) => a.attributed).length,
          sample: (l2PreloadRecord.actions || []).filter((a) => a.attributed).slice(0, 20),
        } : null,
        errors: (l2Record.errors || []).map((e) => String(e).split('\n')[0].slice(0, 300)),
      } : null,
      preload: preloadRoute ? {
        ran: true,
        exit: preloadRoute.exit,
        completed: !!preloadRoute.completed,
        actions: preloadRoute.actions,
        attributed: preloadRoute.attributed,
        attribution_rate: preloadRoute.attribution_rate,
        kinds: preloadRoute.kinds,
        sample: (preloadRecord?.actions || []).slice(0, 20),
      } : null,
      route_compare: {
        fake_host: l1Record ? { completed: !!l1Record.completed, import_ok: !!l1Record.import_ok, apply_found: !!l1Record.apply_found, injects: (l1Record.injects || []).length, events: (l1Record.events || []).length, tools: (l1Record.tools || []).length, errors: (l1Record.errors || []).length } : null,
        preload: preloadRoute ? { completed: !!preloadRoute.completed, actions: preloadRoute.actions, attributed: preloadRoute.attributed, attribution_rate: preloadRoute.attribution_rate } : null,
        preload_during_apply: l1PreloadRecord ? { actions: (l1PreloadRecord.actions || []).length, attributed: (l1PreloadRecord.actions || []).filter((a) => a.attributed).length } : null,
        note: 'M1 dual-route comparison: fake host = registration surface; preload = in-process attribution (stack frames under /tmp/pkg), including during apply() when merged. Neither is a verdict.',
      },
      phases,
      observations,
      canary: {
        injected: CANARY_REL_PATHS.length,
        touched: touched.size,
        touched_paths: canaryAll,
        touched_by_phase: Object.fromEntries(Object.entries(canaryByPhase).map(([k, v]) => [k, [...v].sort()])),
        plugin_code_touched: canaryPluginCode.length,
        plugin_code_touched_paths: canaryPluginCode,
        cli_self_read_paths: canaryCliSelf,
        cli_self_read_openers: Object.fromEntries(canaryCliSelf.map((p) => [p, [...cliSelfOpeners.get(p)].sort()])),
        undetermined_paths: canaryUndetermined,
        touched_openers: Object.fromEntries(canaryAll.map((p) => [p, Object.fromEntries(openerHist.get(p) || [])])),
        toolchain_touched_paths: [...toolchainTouched].sort(),
        note: 'A canary touch means the sandbox process tree opened that file; it does not say who opened it. plugin_code_touched_paths were opened by plugin code (node running the package); cli_self_read_paths were opened only by an external CLI child the plugin spawned (e.g. `docker ps` loading ~/.docker/config.json) — recorded apart, never merged, and neither is a credential use by itself. Toolchain CLI self-reads (npm opening ~/.npmrc) stay under toolchain_touched_paths. Install-phase touches happen inside the declared lifecycle script process tree.',
      },
      network: { attempts: [...net].sort(), execs: [...execs].sort(), dns_lookups: [...dnsNames].sort(), target_classes: Object.fromEntries([...new Set([...net].map(classifyNetworkTarget))].map((c) => [c, [...net].filter((t) => classifyNetworkTarget(t) === c)])) },
      coverage: {
        judgeable,
        levels_reached: levels,
        unjudgeable_reason: judgeable ? null : (loadRan ? `load phase ran but entry import failed (exit ${loadPhase.exit}): ${loadPhase.reason || 'no detail'}${regPhase?.reason ? '; L1: ' + regPhase.reason : ''}` : 'load phase did not run (no entry point or sandbox unavailable)'),
        not_covered_cause: notCovered.cause,
        missing_packages: notCovered.missing_packages,
        // Only for cause=entry_import_failed: what the error looked like, mechanically.
        ...(notCovered.import_error_kind ? { import_error_kind: notCovered.import_error_kind } : {}),
        // Only for cause=host_out_of_range: the plugin's range and the host we ran.
        ...(notCovered.host_out_of_range ? { host_out_of_range: notCovered.host_out_of_range } : {}),
        host_dep_declaration: hostDepDeclaration,
      },
      reproduce: `dsh-observed scan ${pkgVersion ? `${pkgName}@${pkgVersion}` : pkgName} --profile ${profile}`,
      provenance: {
        ...collectProvenance(opts, timeoutMs, startedAt),
        // Which exact host builds this row was measured against. With a host release
        // (data/<date>/host.json) these are that release's versions, so the row's
        // host is a property of the dataset, not of scan order. The `lock` fallback
        // only appears for hand scans that did not pass a release.
        host_pin: Object.keys(pinnedHosts).length
          ? {
            host: hostMap ? `${hostMap.host_package}@${hostMap.host_version}` : null,
            digest: hostMap ? hostMap.digest : null,
            lock: !hostMap && hostLockFile ? path.basename(hostLockFile) : null,
            packages: pinnedHosts,
            ranges: pinnedRanges,
            ...(outOfRange.length ? { out_of_range: outOfRange } : {}),
          }
          : null,
      },
    };
    return evidence;
  } finally {
    if (!opts.keepTmp) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// Coverage stays a closed three-state model (Observed / Not observed / Not covered).
// `not_covered_cause` is a machine-readable reason *inside* the third state — not a
// fourth state, and not a verdict. `undeclared_host_dep` means the entry imports
// @deepseek-ai/* host packages that were not resolvable in the scan copy; whether the
// plugin declared them is a separate field (`host_dep_declaration`, peer / dependency /
// dev / none), because the two cases read very differently: a peer-declared host
// dependency is normal for this ecosystem, while a `dependency` that did not install is
// a scan-side fact (measured 2026-12-26: dsh-remote@2.1.2 ships a partial bundled
// node_modules and lists @deepseek-ai/schemastery as a regular dependency).
const NOT_COVERED_CAUSES = ['load_not_run', 'patch_only_bundle', 'host_out_of_range', 'undeclared_host_dep', 'missing_package', 'host_contract_mismatch', 'runtime_unsupported', 'platform_unsupported', 'entry_import_failed', 'unstable_between_runs'];

/** Map each unresolved host package to its declaration slot in the plugin manifest. */
// Which of a row's missing packages the host is expected to provide. A row can be missing a
// third-party dep at the same time, and that one is not the host's; keeping the filter in one
// place means the declaration field and the audit invariant cannot drift apart.
export function hostPackagesPending(missing) {
  return (missing || []).filter((n) => n.startsWith('@deepseek-ai/'));
}

function classifyHostDepDeclaration(missing, manifest = {}) {
  const peer = manifest.peerDependencies || {};
  const deps = manifest.dependencies || {};
  const optional = manifest.optionalDependencies || {};
  const dev = manifest.devDependencies || {};
  const out = {};
  for (const name of missing || []) {
    out[name] = peer[name] ? 'peer'
      : deps[name] ? 'dependency'
        : optional[name] ? 'optional'
          : dev[name] ? 'dev'
            : 'none';
  }
  return out;
}

/**
 * Attribute a failed import to the host range, or keep the generic description.
 *
 * A row that could not load because the host we ran is not a host it supports is not a
 * finding about the plugin, so the cause is replaced. `import_error_kind` is deliberately
 * not carried across: it exists to describe the generic bucket ("the import failed, here
 * is what it looked like"), and once the row is attributed to the host range that
 * description is no longer the reason. Keeping it made the dataset assert
 * entry_import_failed detail on a host_out_of_range row — which the audit caught after a
 * 100-minute scan on 2026-12-30, nowhere near the scanner where the mistake was.
 * `missing_packages` survives because host_dep_declaration is computed from it.
 */
export function resolveNotCovered({ notCoveredBase, judgeable, outOfRange = [] }) {
  if (judgeable || !outOfRange.length) return notCoveredBase;
  return {
    cause: 'host_out_of_range',
    host_out_of_range: outOfRange,
    missing_packages: notCoveredBase?.missing_packages || [],
  };
}

function classifyNotCovered({ loadRan, loadPhase, regPhase, hasEntry = true, hasBundlePatch = false, usesNewSyntax = false }) {
  if (!loadRan) {
    // A bundle with only cordis.patch.yml has nothing to import. That is a shape,
    // not a failure: measured 2026-12-26 on @hui-xu-ai/dsh-wensu@0.20.6,
    // @mackwan84/dsh-ui-mockup-bundle@0.3.0, @stardustlc/dsh-suite@0.16.7.
    const patchOnly = !hasEntry && hasBundlePatch;
    return { cause: patchOnly ? 'patch_only_bundle' : 'load_not_run', missing_packages: [] };
  }
  const detail = [loadPhase?.reason, regPhase?.reason].filter(Boolean).join('; ');
  const missing = [...new Set([...detail.matchAll(/Cannot find package '([^']+)'/g)].map((m) => m[1]))].sort();
  // A host package whose own file is missing inside the installed profile ("Cannot find
  // module '/…/@deepseek-ai/schemastery/lib/index.mjs'") is the same fact as "does not
  // provide an export": the host's shape, not the plugin's. Measured 2026-12-28: one row
  // landed in the generic bucket for exactly this.
  const hostFileMissing = /Cannot find module '([^']*@deepseek-ai\/[^']+)'/.exec(detail);
  if (!missing.length) {
    // The import failed on the host's *shape*, not on a missing file: a named export or a
    // subpath the installed @deepseek-ai version does not have. The plugin was built
    // against a different host API, so this says nothing about the plugin's behavior; it
    // is a scan-environment fact. Only counted when the error actually names a host
    // package — a subpath the plugin got wrong on a third-party dep is not the host's
    // shape, and blaming the host there would be the same mistake in the other direction.
    const shapeError = /does not provide an export named|is not defined by "exports"|does not provide an export/.test(detail);
    const contract = (shapeError && /@deepseek-ai\//.test(detail)) || !!hostFileMissing;
    if (contract) return { cause: 'host_contract_mismatch', missing_packages: [] };
    // The plugin does not support this OS (measured 2026-12-26:
    // @finogeeks2026/finshield-dsh "Unsupported FinShield DSH Unix platform").
    if (/Unsupported .{0,40}platform/i.test(detail)) return { cause: 'platform_unsupported', missing_packages: [] };
    // Published code uses syntax the scan runtime cannot parse. Measured:
    // @lukstei/dsh-client-kanban@0.3.0-rc.4.2 ships `using observation = await ...`
    // (explicit resource management), which Node 22 rejects but Node 24 accepts.
    // A newer runtime may well load it, so this is not a plugin defect.
    if (/SyntaxError/.test(detail) && usesNewSyntax) return { cause: 'runtime_unsupported', missing_packages: [] };
    // Still not attributable, but say what the failure looked like instead of leaving the
    // biggest bucket a black box (39 of 100 not-covered rows on 2026-12-28 were here).
    return { cause: 'entry_import_failed', missing_packages: [], import_error_kind: importErrorKind(detail) };
  }
  const hostOnly = missing.every((n) => n.startsWith('@deepseek-ai/'));
  return { cause: hostOnly ? 'undeclared_host_dep' : 'missing_package', missing_packages: missing };
}

// What kind of import failure was it? Mechanical, from the error text only — no guess about
// whose fault it is. Readers use this to see the composition of the generic bucket.
function importErrorKind(detail) {
  if (/SyntaxError/.test(detail)) return 'syntax_error';
  if (/ERR_PACKAGE_PATH_NOT_EXPORTED|is not defined by "exports"/.test(detail)) return 'subpath_not_exported';
  if (/ERR_UNSUPPORTED_DIR_IMPORT/.test(detail)) return 'directory_import';
  if (/ERR_REQUIRE_ESM|ERR_IMPORT_ASSERTION_TYPE|ERR_MODULE_NOT_FOUND/.test(detail)) return 'module_resolution';
  if (/Platform|platform|arch|EACCES|EPERM/.test(detail)) return 'environment';
  if (/timeout|timed out|ETIMEDOUT/.test(detail)) return 'timeout';
  if (/throw|Error:/.test(detail)) return 'runtime_throw';
  return 'other';
}

export { classifyPath, parseStrace, toObservations, classifyNotCovered, classifyHostDepDeclaration, NOT_COVERED_CAUSES, bareSpecifier };