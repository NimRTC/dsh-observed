// M1-3 preload route (control / comparison for the L1 fake-host route).
// Loaded with `node --import` BEFORE the plugin entry, inside the same
// bwrap+strace sandbox. Patches the few host APIs plugins use for file /
// network / process actions and records each call WITH a stack walk, so an
// action can be attributed to plugin code (a frame under /tmp/pkg, outside
// node_modules) rather than merely observed at syscall level. Best-effort:
// ESM named imports of node builtins may bypass property patching, which is
// exactly the kind of blind spot the dual-route comparison is meant to
// measure. Record lands in $PRELOAD_OUT (/tmp/out/preload-record.json).
import fs from 'node:fs';
import net from 'node:net';
import childProcess from 'node:child_process';

const outPath = process.env.PRELOAD_OUT || '/tmp/out/preload-record.json';
const record = { actions: [], errors: [], plugin_frames_seen: 0, dep_frames_seen: 0 };
Error.stackTraceLimit = 50;

function frames() {
  const holder = {};
  Error.captureStackTrace(holder);
  return String(holder.stack || '').split('\n').slice(1);
}

function classifyStack() {
  const lines = frames();
  let plugin = null;
  let dep = null;
  let loader = false;
  for (const l of lines) {
    if (l.includes('node:internal/modules/')) loader = true;
    if (!l.includes('/tmp/pkg/') || l.includes('.dsh-observed-preload') || l.includes('.dsh-observed-l1-runner') || l.includes('[eval')) continue;
    if (l.includes('/tmp/pkg/node_modules/')) { if (!dep) dep = l.trim().slice(0, 240); continue; }
    plugin = l.trim().slice(0, 240);
    break;
  }
  return { plugin, dep, loader, all: lines.slice(0, 12).map((l) => l.trim().slice(0, 160)) };
}

function note(kind, detail) {
  if (record.actions.length >= 1000) return;
  const detailStr = String(detail).slice(0, 300);
  const c = classifyStack();
  // Node ESM/CJS loader reads every imported module file via the same fs
  // APIs. Those are import machinery, not plugin actions — skip them when
  // the stack is loader-dominated and the target is a module file URL/path
  // under the package. (A plugin explicitly reading its own .js file is a
  // rare false-negative; strace still records the syscall.)
  const isModuleTarget = /(?:^file:\/\/\/tmp\/pkg\/|\/tmp\/pkg\/).*\.(?:m?js|cjs|json)$/.test(detailStr)
    || detailStr.startsWith('file:///tmp/pkg/');
  if (c.loader && isModuleTarget && !c.plugin) return;
  const attributed = !!c.plugin;
  if (attributed) record.plugin_frames_seen++;
  else if (c.dep) record.dep_frames_seen++;
  record.actions.push({
    kind,
    detail: detailStr,
    attributed,
    attributed_to: attributed ? 'plugin' : (c.dep ? 'dependency' : null),
    frame: c.plugin || c.dep,
    loader: c.loader || undefined,
  });
}

function flush() {
  try { fs.writeFileSync(outPath, JSON.stringify(record, null, 1) + '\n'); } catch {}
}

function patch(obj, name, kind, detailOf) {
  const orig = obj?.[name];
  if (typeof orig !== 'function') return;
  try {
    obj[name] = function patched(...args) {
      try { note(kind, detailOf(args)); } catch {}
      return orig.apply(this, args);
    };
  } catch { record.errors.push(`patch failed: ${name}`); }
}

// fs sync + callback reads (the canary-relevant surface)
for (const m of ['readFileSync', 'readFile', 'readdirSync', 'readdir', 'statSync', 'stat', 'existsSync', 'accessSync', 'access', 'createReadStream', 'openSync']) {
  patch(fs, m, 'file_read', (a) => (a[0] && a[0].href) || a[0]);
}
// fs.promises — most modern plugins use this, not the callback API.
if (fs.promises) {
  for (const m of ['readFile', 'readdir', 'stat', 'access', 'open', 'readlink']) {
    patch(fs.promises, m, 'file_read', (a) => (a[0] && a[0].href) || a[0]);
  }
}
const netDetail = (a) => {
  const o = a[0];
  if (o && typeof o === 'object') return `${o.host || o.hostname || ''}:${o.port || ''}`;
  return String(o);
};
patch(net, 'connect', 'network_attempt', netDetail);
patch(net, 'createConnection', 'network_attempt', netDetail);
for (const m of ['exec', 'execSync', 'spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) {
  const detailOf = (a) => Array.isArray(a[0]) ? a[0].join(' ') : a[0];
  patch(childProcess, m, 'exec', detailOf);
  if (childProcess.default && childProcess.default !== childProcess) patch(childProcess.default, m, 'exec', detailOf);
}

process.on('exit', flush);
process.on('beforeExit', flush);
console.log('PRELOAD_READY');
