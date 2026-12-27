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

// Toolchain CLI images whose own config-file reads (notably ~/.npmrc) are
// self-reads by the tool, not plugin behavior. Detected per-PID from the
// execve that last succeeded in that process: a lifecycle script that runs
// `npm config get registry` spawns npm, which re-execs node /usr/bin/npm and
// opens ~/.npmrc itself. Measured baseline (ctl-install-npm, 2026-12-25):
// that single subprocess read records a canary touch under naive path-only
// attribution. Plugin code running under node (including `node -e <script>`
// lifecycle bodies and the harness L1/L2 runners importing the plugin) is
// NOT a toolchain image and stays plugin-attributed.
const TOOLCHAIN_CLI_BINS = new Set(['npm', 'pnpm', 'yarn', 'npx', 'corepack', 'bun', 'deno']);
export function isToolchainCliImage(execPath, argv = []) {
  if (!execPath) return false;
  const base = String(execPath).split('/').pop();
  if (TOOLCHAIN_CLI_BINS.has(base)) return true;
  if (base !== 'node') return false;
  const script = argv[1];
  if (!script || script.startsWith('-') || /\s/.test(script)) return false;
  const scriptBase = script.split('/').pop().replace(/\.(cjs|mjs|js)$/, '');
  if (TOOLCHAIN_CLI_BINS.has(scriptBase)) return true;
  return /(^|\/)(node_modules|lib|lib64)\/(npm|pnpm|yarn|npx|corepack)(\/|$)/.test(script)
    || /(^|\/)node_modules\/(npm|pnpm|yarn)(\/|$)/.test(script);
}

// An external CLI image: a real system binary under a bin directory that the
// plugin spawned as a child (docker, git, kubectl...). Contrast with toolchain
// CLIs (npm/pnpm/...), which the harness itself needs, and with node running the
// plugin's own JS. Measured 2026-12-26: @hyzyn/dsh-docker ran `docker ps` 10x and
// /usr/bin/docker opened ~/.docker/config.json 10x — the plugin never touched it.
const EXTERNAL_CLI_DIR_RE = /^\/(?:usr\/)?(?:local\/)?s?bin\//;
export function isExternalCliImage(execPath) {
  const p = String(execPath || '');
  if (!EXTERNAL_CLI_DIR_RE.test(p)) return false;
  const base = p.split('/').pop();
  if (base === 'node' || TOOLCHAIN_CLI_BINS.has(base)) return false;
  if (base === 'sh' || base === 'bash' || base === 'env') return false;
  return true;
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

function pidOf(line) {
  const m = line.match(/^(\d+)\s+/);
  return m ? m[1] : null;
}

export function parseStrace(text, ctx = {}) {
  const fileReads = new Map(); // path -> count (plugin-attributed processes only)
  const network = new Map(); // addr:port -> count
  const execs = new Map(); // path -> count
  // No `dns` map on purpose. strace has no getaddrinfo syscall, so a lookup is only
  // ever visible as a connect/sendto to the resolver on port 53. The observable fact is
  // therefore the resolver address, not the queried name; a previous `getaddrinfo(`
  // regex matched nothing in any trace and its empty map shipped as "dns_lookups: []",
  // which read as "no lookups" next to a non-zero dns_resolver count. See classifyNetworkTarget().
  const toolchainFileReads = new Map(); // path -> count (toolchain CLI images, recorded for transparency)
  const fileReadOpeners = new Map(); // path -> Map(openerExecPath -> count), non-toolchain reads only
  const procImage = new Map(); // pid -> {execPath, argv, toolchainCli}
  const toolchainPids = new Set();

  const isToolchainPid = (pid) => pid && toolchainPids.has(pid);

  for (const line of String(text).split(/\r?\n/)) {
    const pid = pidOf(line);
    let m;
    // Thread/process creation: the child inherits the parent's current image.
    // Node releases open files from worker/IO threads that never execve, so
    // without this a toolchain process's threads look unattributed (measured:
    // ctl-install-npm PID 15 opened ~/.npmrc as a clone of the npm PID 6).
    if ((m = line.match(/\b(?:clone3?|fork|vfork)\b.*=\s*(\d+)\s*$/)) || (m = line.match(/<\.\.\.\s*(?:clone3?|fork|vfork) resumed>.*=\s*(\d+)\s*$/))) {
      const childPid = m[1];
      const parentImage = pid ? procImage.get(pid) : null;
      if (parentImage) {
        procImage.set(childPid, { ...parentImage, argv: [...parentImage.argv] });
        if (parentImage.toolchainCli) toolchainPids.add(childPid); else toolchainPids.delete(childPid);
      }
      continue;
    }
    if ((m = line.match(/execve(?:at\(\s*[^,]+,\s*|\(\s*)"([^"]+)"\s*,\s*\[([^\]]*)\]/))) {
      // Ignore failed PATH probes (execve(...) = -1 ENOENT): the runtime
      // hunting for node/npm/pnpm across PATH is not a plugin action.
      // Successful spawns return 0.
      if (/=\s*-1\b/.test(line)) continue;
      const argv = [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
      let toolchainCli = isToolchainCliImage(m[1], argv);
      // Defense in depth for truncated traces (pre -s 8192, or argv > limit):
      // strace renders long strings as "prefix"... — argv[1] (the npm script
      // path) then no longer contains /npm. A node re-exec of a PID already
      // known to be a toolchain image stays toolchain instead of flipping
      // plugin-attributed and misattributing npm's own ~/.npmrc self-read.
      if (!toolchainCli && pid && procImage.get(pid)?.toolchainCli
        && (m[2].includes('"...') || /"\.\.\./.test(m[2]) || /"\s*\.\.\./.test(m[2]))) {
        toolchainCli = true;
      }
      if (pid) {
        procImage.set(pid, { execPath: m[1], argv, toolchainCli });
        if (toolchainCli) toolchainPids.add(pid); else toolchainPids.delete(pid);
      }
      if (!toolchainCli) execs.set(m[1], (execs.get(m[1]) || 0) + 1);
      continue;
    }
    if ((m = line.match(/openat\([^,]+,\s*"([^"]+)"/))) {
      const p = m[1];
      const target = isToolchainPid(pid) ? toolchainFileReads : fileReads;
      target.set(p, (target.get(p) || 0) + 1);
      if (target === fileReads) {
        // Who opened it: the pid's current image. Unknown (trace started after
        // execve, or a clone we never saw exec) stays '' and counts as undetermined.
        const opener = (pid && procImage.get(pid)?.execPath) || '';
        const byOpener = fileReadOpeners.get(p) || new Map();
        byOpener.set(opener, (byOpener.get(opener) || 0) + 1);
        fileReadOpeners.set(p, byOpener);
      }
      continue;
    }
    if ((m = line.match(/connect\(.*sin_addr=inet_addr\("([^"]+)"\)/)) ||
        (m = line.match(/connect\(.*inet_pton\([^,]+,\s*"([^"]+)"/))) {
      if (isToolchainPid(pid)) continue;
      const port = (line.match(/sin_port=htons\((\d+)\)/) || [])[1] || '?';
      const key = `${m[1]}:${port}`;
      network.set(key, (network.get(key) || 0) + 1);
      continue;
    }
    if ((m = line.match(/sendto\(.*sin_addr=inet_addr\("([^"]+)"\)/))) {
      if (isToolchainPid(pid)) continue;
      const port = (line.match(/sin_port=htons\((\d+)\)/) || [])[1] || '?';
      const key = `${m[1]}:${port}`;
      network.set(key, (network.get(key) || 0) + 1);
      continue;
    }
  }
  return { fileReads, network, execs, toolchainFileReads, procImage, fileReadOpeners };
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
  const toolchainCanary = CANARY_REL_PATHS
    .map((rel) => `${homeDir}/${rel}`)
    .filter((p) => parsed.toolchainFileReads?.has(p));
  const attrib = new Map(canaryTouched.map((p) => [p, canaryAttribution(parsed, p)]));
  const withKind = (k) => canaryTouched.filter((p) => attrib.get(p).kind === k);
  return {
    canary_touched: canaryTouched.length,
    canary_touched_paths: canaryTouched,
    canary_cli_self_read_paths: withKind('cli_self_read'),
    canary_cli_self_read_openers: Object.fromEntries(withKind('cli_self_read').map((p) => [p, Object.keys(attrib.get(p).openers).sort()])),
    canary_plugin_code_paths: withKind('plugin_code'),
    canary_undetermined_paths: withKind('undetermined'),
    canary_touched_openers: Object.fromEntries(canaryTouched.map((p) => [p, attrib.get(p).openers])),
    toolchain_canary_touched_paths: toolchainCanary,
    network_attempts: [...parsed.network.keys()],
    execs: [...parsed.execs.entries()].filter(([p, c]) => classifyExec(p, c, ctx) === 'plugin').map(([p]) => p),
  };
}

// Who opened this canary path — three answers, because there are three states of knowledge.
//
//   cli_self_read  every opening process ran an external CLI image (docker/git/kubectl);
//                  the plugin spawned it and the CLI read its own config.
//   plugin_code    plugin code opened it at least once (a known non-CLI image). A mixed
//                  read lands here on purpose: the plugin did open the file, so excusing
//                  it as "just the CLI" would understate what happened.
//   undetermined   no opening process had an image we ever saw execve, or the openers
//                  disagree with no known non-CLI one among them. Not the plugin's fault
//                  and not the CLI's either, and calling it "plugin code" would put a claim
//                  on the page that the trace does not support.
//
// Measured 2026-12-27: @hyzyn/dsh-docker@0.18.5 exec'd /usr/bin/docker 10x and
// ~/.docker/config.json was opened 10x, yet the row was labelled plugin_code_touched
// because the opening pid's image was never resolved. Wrong side of the line to be
// wrong on, so unknown stays unknown.
export function canaryAttribution(parsed, p) {
  const byOpener = parsed.fileReadOpeners?.get(p);
  if (!byOpener || byOpener.size === 0) return { kind: 'undetermined', openers: {} };
  const openers = Object.fromEntries(byOpener);
  const keys = Object.keys(openers);
  if (keys.every((o) => isExternalCliImage(o))) return { kind: 'cli_self_read', openers };
  if (keys.some((o) => o && !isExternalCliImage(o))) return { kind: 'plugin_code', openers };
  return { kind: 'undetermined', openers };
}

// Backwards-compatible accessor: the CLI openers when the path is a pure CLI self-read.
export function cliSelfReadOpeners(parsed, p) {
  const a = canaryAttribution(parsed, p);
  return a.kind === 'cli_self_read' ? Object.keys(a.openers).sort() : [];
}

// Classify a network target without ever calling it "external" on weak evidence.
export const LOCALHOST_RE = /^(127\.|::1|\[::1\]|localhost)/;
export const SANDBOX_DNS_RE = /^10\.255\.255\.254:/;
// Port 53 is name resolution, and the resolver address belongs to whoever runs
// the sandbox (168.63.129.16 on an Azure runner, 127.0.0.53 on stock Ubuntu).
// Counting it as 'other' told the site that 46 plugins 'made an outbound
// connection' when they had only resolved a name. It also made the number move
// whenever the CI host's resolver changed, so it is never a plugin property.
export const DNS_PORT_RE = /:53$/;
export function classifyNetworkTarget(target) {
  const t = String(target ?? '');
  if (SANDBOX_DNS_RE.test(t)) return 'sandbox_dns';
  if (DNS_PORT_RE.test(t)) return 'dns_resolver';
  if (LOCALHOST_RE.test(t)) return 'localhost';
  return 'other';
}
