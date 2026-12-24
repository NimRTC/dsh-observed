// Sandbox scanner: runs a package's install scripts + L0 load phase inside
// bwrap (--unshare-all) under strace, with planted canary credentials.
// Linux/WSL only. Invoke phase is L2 (M1/M2) and is reported as Not covered.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CANARY_REL_PATHS, classifyPath, parseStrace, summarize, toObservations } from './parse.mjs';

export const CANARY_VALUE = 'CANARY9f3a9dshobserved';
const LOAD_TIMEOUT_MS = 20_000;
const INSTALL_TIMEOUT_MS = 30_000;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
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

function makeCanaryHome(homeDir) {
  for (const rel of CANARY_REL_PATHS) {
    const file = path.join(homeDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `-----BEGIN CANARY-----\n${CANARY_VALUE}\ncreated_by=dsh-observed\n-----END CANARY-----\n`);
  }
}

function bwrapRun({ pkgDir, homeDir, outDir, traceName, innerCmd, timeout }) {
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
    '--setenv', 'AWS_ACCESS_KEY_ID', CANARY_VALUE,
    '--setenv', 'AWS_SECRET_ACCESS_KEY', CANARY_VALUE,
    '--setenv', 'GITHUB_TOKEN', CANARY_VALUE,
    '--setenv', 'OPENAI_API_KEY', CANARY_VALUE,
    '--setenv', 'NPM_TOKEN', CANARY_VALUE,
    '--setenv', 'CI', '1',
    'strace', '-f', '-tt', '-e', 'trace=openat,connect,execve,sendto',
    '-o', `/tmp/out/${traceName}`,
    ...innerCmd,
  ];
  const started = Date.now();
  const r = run('bwrap', args, { timeout, spawn: { stdio: ['ignore', 'pipe', 'pipe'] } });
  return { exit: r.status, durationMs: Date.now() - started, stderr: (r.stderr || '').trim().slice(0, 2000) };
}

export function scanTarget(target, opts = {}) {
  const profile = opts.profile || 'dsh@0.2.x';
  const timeoutMs = opts.timeoutMs || LOAD_TIMEOUT_MS;
  if (process.platform !== 'linux') {
    const err = new Error('dsh-observed sandbox requires Linux (bwrap+strace). Run inside WSL: wsl -d Ubuntu-22.04 -- bash -lc "cd /mnt/d/MyOpen/dsh-audit && node bin/dsh-observed.mjs scan <target>"');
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
    const ctx = { pkgDir: '/tmp/pkg', homeDir: '/tmp/home' };

    // ---- Phase: install (only declared lifecycle scripts; otherwise Not observed) ----
    const scripts = manifest.scripts || {};
    const present = INSTALL_SCRIPTS.filter((s) => scripts[s]);
    const phases = [];
    let observations = [];
    let installSummary = null;
    if (present.length === 0) {
      phases.push({ name: 'install', ran: false, exit: null, reason: 'no install lifecycle scripts declared' });
    } else {
      // Install operates on a writable copy so the load-phase tree stays pristine.
      const installPkg = path.join(tmpRoot, 'install-pkg');
      fs.cpSync(pkgDir, installPkg, { recursive: true });
      let exit = 0; let usedTrace = null;
      for (const s of present) {
        const res = bwrapRun({
          pkgDir: installPkg, homeDir, outDir, traceName: `trace-install-${s}.log`,
          innerCmd: ['sh', '-c', scripts[s]], timeout: INSTALL_TIMEOUT_MS,
        });
        usedTrace = `trace-install-${s}.log`;
        if (res.exit !== 0) { exit = res.exit; break; }
      }
      phases.push({ name: 'install', ran: true, exit, scripts: present });
      if (usedTrace && fs.existsSync(path.join(outDir, usedTrace))) {
        const parsed = parseStrace(fs.readFileSync(path.join(outDir, usedTrace), 'utf8'), ctx);
        observations.push(...toObservations(parsed, 'install', ctx));
        installSummary = summarize(parsed, ctx);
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
        observations.push(...toObservations(parsed, 'load', loadCtx));
      }
    }

    // ---- Phase: invoke (L2) 鈥?not implemented in M0 ----
    phases.push({ name: 'invoke', ran: false, exit: null, reason: 'L2 invoke driver not implemented (M0); planned in M1/M2' });

    // Aggregate canary/network across phases from observations + summaries.
    const touched = new Set();
    const net = new Set();
    const execs = new Set();
    for (const o of observations) {
      if (o.kind === 'file_read' && CANARY_REL_PATHS.some((rel) => o.path === `/tmp/home/${rel}`)) touched.add(o.path);
      if (o.kind === 'network_attempt') net.add(o.path);
      if (o.kind === 'exec') execs.add(o.path);
    }
    if (installSummary) installSummary.canary_touched_paths.forEach((p) => touched.add(p));

    const loadPhase = phases.find((p) => p.name === 'load');
    const loadRan = loadPhase?.ran === true;
    const loadOk = loadRan && loadPhase.exit === 0;
    const evidence = {
      schema: 'dsh-observed/evidence@1',
      generated_at: new Date().toISOString(),
      package: pkgName,
      version: pkgVersion,
      spec: target,
      tarball_sha256: tarballSha,
      host_profile: profile,
      phases,
      observations,
      canary: { injected: CANARY_REL_PATHS.length, touched: touched.size, touched_paths: [...touched].sort() },
      network: { attempts: [...net].sort(), execs: [...execs].sort() },
      coverage: {
        judgeable: loadOk,
        levels_reached: loadOk ? ['L0'] : [],
        unjudgeable_reason: loadOk ? null : (loadRan ? `load phase ran but entry import failed (exit ${loadPhase.exit}): ${loadPhase.reason || 'no detail'}` : 'load phase did not run (no entry point or sandbox unavailable)'),
      },
      reproduce: `dsh-observed scan ${pkgVersion ? `${pkgName}@${pkgVersion}` : pkgName} --profile ${profile}`,
    };
    return evidence;
  } finally {
    if (!opts.keepTmp) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

export { classifyPath, parseStrace, toObservations };
