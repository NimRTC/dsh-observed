import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyExec, classifyPath, parseStrace, toObservations } from '../lib/parse.mjs';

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

test('parseStrace: openat/connect/execve/getaddrinfo', () => {
  const trace = [
    '123 10:00:00.000 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '123 10:00:00.001 openat(AT_FDCWD, "/tmp/home/.npmrc", O_RDONLY) = 3',
    '123 10:00:00.002 openat(AT_FDCWD, "/usr/lib/node/index.js", O_RDONLY) = 3',
    '123 10:00:00.003 connect(5, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("93.184.216.34")}, 16) = -1 EINPROGRESS',
    '123 10:00:00.004 execve("/bin/sh", ["sh", "-c", "echo pwned"], 0x1) = 0',
    '123 10:00:00.005 getaddrinfo("example.com", "80", NULL, 0x2) = 0',
  ].join('\n');
  const parsed = parseStrace(trace, ctx);
  assert.equal(parsed.fileReads.get('/tmp/home/.npmrc'), 2);
  assert.equal(parsed.network.get('93.184.216.34:80'), 1);
  assert.equal(parsed.execs.get('/bin/sh'), 1);
  assert.equal(parsed.dns.get('example.com'), 1);
  const obs = toObservations(parsed, 'load', ctx);
  assert.deepEqual(obs.map((o) => o.kind), ['exec', 'file_read', 'network_attempt']);
  assert.ok(obs.every((o) => o.verdict === 'plugin'));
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
