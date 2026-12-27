// Who opened a canary file? The evidence already records that a path was opened;
// this checks the opener split added 2026-12-26: plugin code (node running the
// package) vs an external CLI child reading its own config (docker ps -> ~/.docker
// config.json). Neither is a credential use, but merging them would overstate plugin
// intent. Synthetic strace, so this runs on any platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cliSelfReadOpeners, parseStrace, summarize, isExternalCliImage } from '../lib/parse.mjs';

const open = (pid, p) => `${pid} openat(AT_FDCWD, "${p}", O_RDONLY|O_CLOEXEC) = 3`;

test('plugin code reading ~/.npmrc stays a plugin-code touch', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    open(10, '/tmp/home/.npmrc'),
  ].join('\n');
  const s = summarize(parseStrace(trace), {});
  assert.deepEqual(s.canary_touched_paths, ['/tmp/home/.npmrc']);
  assert.equal(s.canary_touched, 1);
  assert.deepEqual(s.canary_plugin_code_paths, ['/tmp/home/.npmrc']);
  assert.deepEqual(s.canary_cli_self_read_paths, []);
});

test('docker reading ~/.docker/config.json is a CLI self-read, not plugin code', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    '11 execve("/usr/bin/docker", ["docker", "ps"], 0x0) = 0',
    open(11, '/tmp/home/.docker/config.json'),
  ].join('\n');
  const parsed = parseStrace(trace);
  const s = summarize(parsed, {});
  assert.deepEqual(s.canary_touched_paths, ['/tmp/home/.docker/config.json']);
  assert.deepEqual(s.canary_cli_self_read_paths, ['/tmp/home/.docker/config.json']);
  assert.deepEqual(s.canary_plugin_code_paths, []);
  assert.deepEqual(s.canary_cli_self_read_openers, { '/tmp/home/.docker/config.json': ['/usr/bin/docker'] });
  assert.deepEqual(cliSelfReadOpeners(parsed, '/tmp/home/.docker/config.json'), ['/usr/bin/docker']);
});

test('a mixed read (plugin code and a CLI child) resolves to plugin code', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    open(10, '/tmp/home/.npmrc'),
    '11 execve("/usr/bin/docker", ["docker", "ps"], 0x0) = 0',
    open(11, '/tmp/home/.npmrc'),
  ].join('\n');
  const parsed = parseStrace(trace);
  const s = summarize(parsed, {});
  assert.deepEqual(s.canary_cli_self_read_paths, [], 'mixed must not be excused as a CLI read');
  assert.deepEqual(s.canary_plugin_code_paths, ['/tmp/home/.npmrc']);
});

// Measured 2026-12-27: @hyzyn/dsh-docker@0.18.5 exec'd docker 10x and ~/.docker/
// config.json was opened 10x, but the opening pid had no image in the trace, so the
// row read "plugin_code_touched: 1". A read we cannot attribute is not a plugin read.
test('a read whose opening process was never seen exec is undetermined, not plugin code', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    open(99, '/tmp/home/.docker/config.json'),
  ].join('\n');
  const parsed = parseStrace(trace);
  const s = summarize(parsed, {});
  assert.deepEqual(s.canary_touched_paths, ['/tmp/home/.docker/config.json']);
  assert.deepEqual(s.canary_plugin_code_paths, [], 'unknown opener must not be reported as plugin code');
  assert.deepEqual(s.canary_cli_self_read_paths, [], 'nor as a CLI self-read');
  assert.deepEqual(s.canary_undetermined_paths, ['/tmp/home/.docker/config.json']);
  assert.deepEqual(s.canary_touched_openers, { '/tmp/home/.docker/config.json': { '': 1 } });
});

test('execveat is resolved as an image too, so the opener is not lost', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    '11 execveat(AT_FDCWD, "/usr/bin/docker", ["docker", "ps"], 0x0, 0) = 0',
    open(11, '/tmp/home/.docker/config.json'),
  ].join('\n');
  const parsed = parseStrace(trace);
  const s = summarize(parsed, {});
  assert.deepEqual(s.canary_cli_self_read_paths, ['/tmp/home/.docker/config.json']);
  assert.deepEqual(s.canary_touched_openers, { '/tmp/home/.docker/config.json': { '/usr/bin/docker': 1 } });
});

test('a clone/thread of the CLI child inherits the CLI image', () => {
  const trace = [
    '10 execve("/usr/bin/node", ["node", "-e", "x"], 0x0) = 0',
    '11 execve("/usr/bin/docker", ["docker", "ps"], 0x0) = 0',
    '11 clone(child_stack=NULL, flags=CLONE_VM|CLONE_FS, child_tidptr=0x1) = 12',
    open(12, '/tmp/home/.docker/config.json'),
  ].join('\n');
  const s = summarize(parseStrace(trace), {});
  assert.deepEqual(s.canary_cli_self_read_paths, ['/tmp/home/.docker/config.json']);
});

test('toolchain CLI reads still land in their own bucket, not the CLI-self bucket', () => {
  const trace = [
    '10 execve("/usr/bin/npm", ["npm", "config", "get", "registry"], 0x0) = 0',
    open(10, '/tmp/home/.npmrc'),
  ].join('\n');
  const s = summarize(parseStrace(trace), {});
  assert.deepEqual(s.canary_touched_paths, []);
  assert.deepEqual(s.toolchain_canary_touched_paths, ['/tmp/home/.npmrc']);
});

test('isExternalCliImage excludes node, toolchain bins, shells and interpreters', () => {
  assert.equal(isExternalCliImage('/usr/bin/docker'), true);
  assert.equal(isExternalCliImage('/usr/local/bin/kubectl'), true);
  assert.equal(isExternalCliImage('/usr/bin/git'), true);
  assert.equal(isExternalCliImage('/usr/bin/node'), false);
  assert.equal(isExternalCliImage('/usr/bin/npm'), false);
  assert.equal(isExternalCliImage('/usr/bin/sh'), false);
  assert.equal(isExternalCliImage('/tmp/pkg/node_modules/.bin/foo'), false);
  assert.equal(isExternalCliImage(''), false);
});
