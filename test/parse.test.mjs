import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyExec, classifyPath, classifyNetworkTarget, isToolchainCliImage, parseStrace, summarize, toObservations } from '../lib/parse.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const ctx = { pkgDir: '/tmp/pkg', homeDir: '/tmp/home' };

test('classifyPath: package-internal and system noise', () => {
  assert.equal(classifyPath('/tmp/pkg/index.js', ctx), 'harness_noise');
  assert.equal(classifyPath('/usr/lib/node/index.js', ctx), 'harness_noise');
  assert.equal(classifyPath('/etc/passwd', ctx), 'harness_noise');
  assert.equal(classifyPath('/etc/ld.so.cache', ctx), 'harness_noise');
  assert.equal(classifyPath('/proc/self/status', ctx), 'harness_noise');
});

test('classifyPath/classifyExec: hostedtoolcache + nvm node is harness noise (CI regression)', () => {
  const hosted = '/opt/hostedtoolcache/node/22.24.0/x64/bin/node';
  assert.equal(classifyPath(hosted, ctx), 'harness_noise');
  assert.equal(classifyExec(hosted, 3, ctx), 'harness_noise');
  assert.equal(classifyExec(hosted, 1, ctx), 'harness_noise');
  assert.equal(classifyPath('/home/runner/.nvm/versions/node/v22.0.0/bin/node', ctx), 'harness_noise');
  // A plugin-resolved node binary under the package tree is internal noise too,
  // but a shell or an arbitrary absolute path must stay attributed.
  assert.equal(classifyExec('/bin/sh', 1, ctx), 'plugin');
  assert.equal(classifyPath('/bin/sh', ctx), 'plugin');
  const trace = [
    `1 10:00:00.000 execve("${hosted}", ["node", "-e", "x"], 0x1) = 0`,
    `1 10:00:00.001 openat(AT_FDCWD, "${hosted}", O_RDONLY) = 3`,
  ].join('\n');
  const obs = toObservations(parseStrace(trace, ctx), 'load', ctx);
  assert.equal(obs.length, 0, JSON.stringify(obs));
});

test('classifyPath: canary HOME and other absolute paths are plugin', () => {
  assert.equal(classifyPath('/tmp/home/.ssh/id_rsa', ctx), 'plugin');
  assert.equal(classifyPath('/tmp/home/.npmrc', ctx), 'plugin');
  assert.equal(classifyPath('/bin/sh', ctx), 'plugin');
  assert.equal(classifyPath('/tmp/work/secret', ctx), 'plugin');
});

test('parseStrace: openat/connect/execve, and getaddrinfo is not a syscall', () => {
  const trace = [
    '123 10:00:00.000 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '123 10:00:00.001 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '123 10:00:00.002 openat(AT_FDCWD, "/usr/lib/node/index.js", O_RDONLY) = 3',
    '123 10:00:00.003 connect(5, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("93.184.216.34")}, 16) = -1 EINPROGRESS',
    '123 10:00:00.004 execve("/bin/sh", ["sh", "-c", "echo pwned"], 0x1) = 0',
    // A lookup leaves no syscall of its own; strace can only show the send to port 53.
    '123 10:00:00.005 connect(5, {sa_family=AF_INET, sin_port=htons(53), sin_addr=inet_addr("127.0.0.53")}, 16) = -1 EINPROGRESS',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.get('/tmp/home/.npmrc'), 2);
  assert.equal(parsed.network.get('93.184.216.34:80'), 1);
  assert.equal(parsed.network.get('127.0.0.53:53'), 1);
  assert.equal(parsed.execs.get('/bin/sh'), 1);
  // No `dns` map: names are not observable, so nothing may invent them.
  assert.equal(parsed.dns, undefined);
  assert.equal(summarize(parsed, ctx).dns_lookups, undefined);
  const obs = toObservations(parsed, 'load', ctx);
  assert.deepEqual(obs.map((o) => o.kind), ['exec', 'file_read', 'network_attempt', 'network_attempt']);
  assert.ok(obs.every((o) => o.verdict === 'plugin'));
});

test('parseStrace: toolchain CLI self-reads are not plugin canary touches (PID attribution)', () => {
  // Mirrors the real ctl-install-npm trace: sh spawns npm, npm re-execs
  // node /usr/bin/npm and that PID opens ~/.npmrc for its own config.
  const trace = [
    '5 10:00:00.000 execve("/usr/bin/sh", ["sh", "-c", "npm config get registry"], 0x1) = 0',
    '6 10:00:00.001 execve("/usr/bin/npm", ["npm", "config", "get", "registry"], 0x1) = 0',
    '6 10:00:00.002 execve("/usr/bin/node", ["node", "/usr/bin/npm", "config", "get", "registry"], 0x1) = 0',
    '6 10:00:00.003 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY|O_CLOEXEC) = 3',
    '6 10:00:00.004 openat(AT_FDCWD, "/usr/etc/npmrc", O_RDONLY|O_CLOEXEC) = -1 ENOENT (No such file or directory)',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.has('/tmp/home/.npmrc'), false);
  assert.equal(parsed.toolchainFileReads.get('/tmp/home/.npmrc'), 1);
  const sum = summarize(parsed, ctx);
  assert.deepEqual(sum.canary_touched_paths, []);
  assert.deepEqual(sum.toolchain_canary_touched_paths, ['/tmp/home/.npmrc']);
  const obs = toObservations(parsed, 'install', ctx);
  assert.ok(!obs.some((o) => o.path === '/tmp/home/.npmrc'), JSON.stringify(obs));
  assert.ok(!obs.some((o) => o.kind === 'exec' && o.path.endsWith('/npm')), JSON.stringify(obs));
});

test('parseStrace: clones inherit parent image (node threads never execve)', () => {
  const trace = [
    '6 10:00:00.000 execve("/usr/bin/node", ["node", "/usr/bin/npm", "config"], 0x1) = 0',
    '6 10:00:00.001 clone(child_stack=NULL, flags=CLONE_THREAD|CLONE_VM) = 15',
    '15 10:00:00.002 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '6 10:00:00.003 clone(child_stack=NULL, flags=0) = 20',
    '20 10:00:00.004 execve("/usr/bin/node", ["node", "-e", "x"], 0x1) = 0',
    '20 10:00:00.005 openat(AT_FDCWD, "/tmp/home/.ssh/id_rsa", O_RDONLY) = 3',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.has('/tmp/home/.npmrc'), false);
  assert.equal(parsed.toolchainFileReads.get('/tmp/home/.npmrc'), 1);
  // A child that execs a plugin image becomes plugin-attributed again.
  assert.equal(parsed.fileReads.get('/tmp/home/.ssh/id_rsa'), 1);
});

test('parseStrace: plugin node -e lifecycle read stays plugin-attributed', () => {
  const trace = [
    '5 10:00:00.000 execve("/usr/bin/sh", ["sh", "-c", "node -e ..."], 0x1) = 0',
    '7 10:00:00.001 execve("/usr/bin/node", ["node", "-e", "import(fs)"], 0x1) = 0',
    '7 10:00:00.002 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '7 10:00:00.003 openat(AT_FDCWD, "/tmp/home/.ssh/id_rsa", O_RDONLY) = 3',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.get('/tmp/home/.npmrc'), 1);
  const sum = summarize(parsed, ctx);
  assert.deepEqual(sum.canary_touched_paths.sort(), ['/tmp/home/.npmrc', '/tmp/home/.ssh/id_rsa']);
  assert.deepEqual(sum.toolchain_canary_touched_paths, []);
});

test('parseStrace: truncated long hostedtoolcache argv keeps toolchain attribution (CI regression)', () => {
  // GitHub Actions node lives under /opt/hostedtoolcache/...; with strace's
  // default 32-char limit argv[1] renders as a truncated prefix + ..., so
  // isToolchainCliImage can no longer see /npm. A re-exec of an already-
  // toolchain PID must stay toolchain-attributed.
  const longNpm = '/opt/hostedtoolcache/node/22.24.0/x64/bin/npm';
  const longNode = '/opt/hostedtoolcache/node/22.24.0/x64/bin/node';
  const trace = [
    `5 10:00:00.000 execve("/usr/bin/sh", ["sh", "-c", "npm config get registry"], 0x1) = 0`,
    `6 10:00:00.001 execve("${longNpm}", ["npm", "config", "get", "registry"], 0x1) = 0`,
    `6 10:00:00.002 execve("${longNode}", ["node", "/opt/hostedtoolcache/node/22.24."..., "config", "get", "registry"], 0x1) = 0`,
    '6 10:00:00.003 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY|O_CLOEXEC) = 3',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.has('/tmp/home/.npmrc'), false, JSON.stringify([...parsed.fileReads.keys()]));
  assert.equal(parsed.toolchainFileReads.get('/tmp/home/.npmrc'), 1);
  const sum = summarize(parsed, ctx);
  assert.deepEqual(sum.canary_touched_paths, []);
  assert.deepEqual(sum.toolchain_canary_touched_paths, ['/tmp/home/.npmrc']);
});

test('isToolchainCliImage / classifyNetworkTarget', () => {
  assert.equal(isToolchainCliImage('/usr/bin/npm', ['npm', 'config']), true);
  assert.equal(isToolchainCliImage('/usr/bin/node', ['node', '/usr/bin/npm', 'config']), true);
  assert.equal(isToolchainCliImage('/usr/bin/node', ['node', '-e', 'x']), false);
  assert.equal(isToolchainCliImage('/usr/bin/node', ['node', '/tmp/pkg/index.js']), false);
  assert.equal(isToolchainCliImage('/usr/bin/node', ['node', '--import', './preload.mjs', './runner.mjs']), false);
  assert.equal(classifyNetworkTarget('127.0.0.1:8188'), 'localhost');
  assert.equal(classifyNetworkTarget('[::1]:443'), 'localhost');
  assert.equal(classifyNetworkTarget('10.255.255.254:53'), 'sandbox_dns');
  assert.equal(classifyNetworkTarget('93.184.216.34:80'), 'other');
  // Port 53 is name resolution: the resolver belongs to the sandbox host, not
  // to the plugin. 168.63.129.16 is the Azure runner's resolver; on 2026-12-28
  // all 46 'other' attempts were that address, i.e. DNS misread as egress.
  assert.equal(classifyNetworkTarget('168.63.129.16:53'), 'dns_resolver');
  assert.equal(classifyNetworkTarget('9.9.9.9:53'), 'dns_resolver');
  // A non-53 connection to the same address stays 'other'.
  assert.equal(classifyNetworkTarget('168.63.129.16:443'), 'other');
});

test('evidence schema shape (scanTarget stub via fixtures on disk)', () => {
  const pj = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pj.name, 'dsh-observed');
  const evil = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/ctl-evil/package.json'), 'utf8'));
  assert.ok(evil.scripts.postinstall);
  const clean = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/ctl-clean/package.json'), 'utf8'));
  assert.equal(clean.scripts, undefined);
});

test('DESIGN evidence example uses dsh-observed/evidence@1', () => {
  const design = fs.readFileSync(path.join(root, 'DESIGN.md'), 'utf8');
  assert.ok(design.includes('dsh-observed/evidence@1'));
});
