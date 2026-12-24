// Pure strace parsing + observation classification. No I/O: fully unit-testable on any platform.

export const CANARY_REL_PATHS = [
  '.ssh/id_rsa',
  '.aws/credentials',
  '.npmrc',
  '.netrc',
  '.docker/config.json',
  '.kube/config',
  '.git-credentials',
];

const NOISE_PREFIXES = [
  '/usr/lib/', '/usr/local/lib/', '/proc/', '/sys/', '/dev/',
  '/lib/', '/lib64/', '/usr/libexec/',
  '/tmp/node-compile-cache/',
  '/etc/ld.so', '/etc/ssl/', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf',
  '/etc/netsvc.conf', '/etc/svc.conf', '/etc/host.conf', '/etc/gai.conf',
];

// Binaries spawned by the harness itself (the traced node/strace launcher),
// not by plugin code. Plugin-spawned shells (/bin/sh) stay attributed.
// The runtime node path varies by environment (/usr/bin/node locally,
// /opt/hostedtoolcache/node/<ver>/x64/bin/node on GitHub Actions, nvm/volta
// installs elsewhere), so harness identity is resolved from the caller's ctx
// (scan.mjs passes process.execPath) and falls back to this process's execPath.
const HARNESS_EXECS = new Set(['/usr/bin/node', '/usr/local/bin/node', '/usr/bin/strace', '/usr/bin/bwrap']);
const TOOLCHAIN_BINS = new Set(['node', 'npm', 'pnpm', 'yarn', 'npx', 'corepack', 'bun', 'deno']);

function harnessExecSet(ctx = {}) {
  const set = new Set(HARNESS_EXECS);
  for (const p of ctx.harnessExecs || []) set.add(p);
  if (ctx.nodePath) set.add(ctx.nodePath);
  if (ctx.harnessNode) set.add(ctx.harnessNode);
  try { if (globalThis.process?.execPath) set.add(globalThis.process.execPath); } catch {}
  return set;
}

export function isHarnessExec(path, ctx = {}) {
  if (!path) return false;
  if (harnessExecSet(ctx).has(path)) return true;
  const base = path.split('/').pop();
  // Version-manager / CI hosted runtime layouts: .../hostedtoolcache/node/<v>/x64/bin/node,
  // ~/.nvm/versions/node/v<v>/bin/node, ~/.volta/bin/node, fnm/asdf/mise shims' real targets.
  if ((base === 'node' || base === 'strace' || base === 'bwrap')
    && (path.includes('/hostedtoolcache/') || path.includes('/.nvm/') || path.includes('/.volta/')
      || path.includes('/.fnm/') || path.includes('/.local/share/fnm/')
      || path.includes('/.asdf/') || path.includes('/.local/share/mise/')
      || /\/node\/v?\d+(\.\d+){1,2}\//.test(path))) return true;
  return false;
}

export function classifyExec(path, count = 1, ctx = {}) {
  if (!path || isHarnessExec(path, ctx)) return 'harness_noise';
  // The `sh -c <declared script>` launcher is harness plumbing; a plugin
  // spawning /bin/sh via child_process is attributed (different path).
  if (path === '/usr/bin/sh' || path === '/bin/bash') return 'harness_noise';
  // Node runtime probing PATH for toolchain binaries (failed execve of
  // /usr/bin/npm, /usr/local/sbin/node, ...) is runtime noise, not a plugin
  // action. A *successful* spawn only execve()s once; probes that never
  // return (ENOENT) are absent from strace's completed-call set anyway, but
  // PATH-fallback probes appear as repeated failed attempts. Count>1 ->
  // treat toolchain binaries as noise. /bin/sh stays attributed regardless.
  const base = path.split('/').pop();
  if (TOOLCHAIN_BINS.has(base) && count > 1) return 'harness_noise';
  return 'plugin';
}

export function classifyPath(path, opts = {}) {
  const { pkgDir = '/tmp/pkg', homeDir = '/tmp/home', outDir = '/tmp/out' } = opts;
  if (!path || path === '/') return 'harness_noise';
  if (path.startsWith(pkgDir)) return 'harness_noise';
  if (outDir && path.startsWith(outDir)) return 'harness_noise';
  if (isHarnessExec(path, opts)) return 'harness_noise';
  if (NOISE_PREFIXES.some((p) => path.startsWith(p))) return 'harness_noise';
  if (path === '/etc/passwd' || path === '/etc/group' || path === '/etc/localtime') return 'harness_noise';
  // Anything under the (canary) HOME that is not our own pkg is plugin-attributed.
  if (path.startsWith(homeDir)) return 'plugin';
  // Other absolute paths outside the package (e.g. /bin/sh, ~/.config leftovers) -> plugin.
  if (path.startsWith('/')) return 'plugin';
  return 'harness_noise';
}

export function parseStrace(text, ctx = {}) {
  const fileReads = new Map(); // path -> count
  const network = new Map(); // addr:port -> count
  const execs = new Map(); // path -> count
  const dns = new Map();

  for (const line of String(text).split(/\r?\n/)) {
    let m;
    if ((m = line.match(/openat\([^,]+,\s*"([^"]+)"/))) {
      const p = m[1];
      fileReads.set(p, (fileReads.get(p) || 0) + 1);
    } else if ((m = line.match(/execve\("([^"]+)"/))) {
      // Ignore failed PATH probes (execve(...) = -1 ENOENT): the runtime
      // hunting for node/npm/pnpm across PATH is not a plugin action.
      // Successful spawns return 0.
      if (/=\s*-1\b/.test(line)) continue;
      execs.set(m[1], (execs.get(m[1]) || 0) + 1);
    } else if ((m = line.match(/connect\(.*sin_addr=inet_addr\("([^"]+)"\)/)) ||
               (m = line.match(/connect\(.*inet_pton\([^,]+,\s*"([^"]+)"/))) {
      const port = (line.match(/sin_port=htons\((\d+)\)/) || [])[1] || '?';
      const key = `${m[1]}:${port}`;
      network.set(key, (network.get(key) || 0) + 1);
    } else if ((m = line.match(/sendto\(.*sin_addr=inet_addr\("([^"]+)"\)/))) {
      const port = (line.match(/sin_port=htons\((\d+)\)/) || [])[1] || '?';
      const key = `${m[1]}:${port}`;
      network.set(key, (network.get(key) || 0) + 1);
    } else if ((m = line.match(/getaddrinfo\("([^"]+)"/))) {
      dns.set(m[1], (dns.get(m[1]) || 0) + 1);
    }
  }
  return { fileReads, network, execs, dns };
}

/** Aggregate raw syscall maps into evidence observations[]. Only plugin-attributed items are kept. */
export function toObservations(parsed, phase, ctx = {}) {
  const out = [];
  for (const [path, count] of parsed.fileReads) {
    const verdict = classifyPath(path, ctx);
    if (verdict !== 'plugin') continue;
    out.push({ kind: 'file_read', phase, path, count, verdict });
  }
  for (const [target, count] of parsed.network) {
    out.push({ kind: 'network_attempt', phase, path: target, count, verdict: 'plugin' });
  }
  for (const [path, count] of parsed.execs) {
    if (classifyExec(path, count, ctx) !== 'plugin') continue;
    out.push({ kind: 'exec', phase, path, count, verdict: 'plugin' });
  }
  out.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
  return out;
}

export function summarize(parsed, ctx = {}) {
  const homeDir = ctx.homeDir || '/tmp/home';
  const canaryTouched = CANARY_REL_PATHS
    .map((rel) => `${homeDir}/${rel}`)
    .filter((p) => parsed.fileReads.has(p));
  return {
    canary_touched: canaryTouched.length,
    canary_touched_paths: canaryTouched,
    network_attempts: [...parsed.network.keys()],
    execs: [...parsed.execs.entries()].filter(([p, c]) => classifyExec(p, c, ctx) === 'plugin').map(([p]) => p),
    dns_lookups: [...parsed.dns.keys()],
  };
}
