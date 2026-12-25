// Publishing gate (docs/PUBLISHING.md items 3,4,7,8,10) + provenance shape.
// Runs on any platform over synthetic evidence; no sandbox required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset, refreshDatasetIndex, sha256Text } from '../lib/dataset.mjs';
import { buildLeaderboard, BOARD_DISCLAIMER } from '../lib/leaderboard.mjs';
import { buildSite } from '../lib/site.mjs';

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-obs-gate-')); }

function ev(pkg, version, over = {}) {
  return {
    schema: 'dsh-observed/evidence@1', package: pkg, version, spec: `${pkg}@${version}`,
    generated_at: '2026-12-25T00:00:00.000Z', tarball_sha256: 'abc', host_profile: 'dsh@0.2.x',
    phases: [{ name: 'load', ran: true, exit: 0 }], observations: [],
    canary: { injected: 7, touched: 0, touched_paths: [], touched_by_phase: {}, toolchain_touched_paths: [] },
    network: { attempts: [], execs: [], target_classes: {} },
    coverage: { judgeable: true, levels_reached: ['L0', 'L1'], unjudgeable_reason: null },
    reproduce: `dsh-observed scan ${pkg}@${version}`,
    provenance: {
      scanner: { name: 'dsh-observed', version: '0.1.0', git_commit: 'deadbeefcafe', git_dirty: false },
      runtime: { node: 'v22.0.0', npm: '10.0.0', platform: 'linux', arch: 'x64', os_release: '6.0', distro: { name: 'Ubuntu', version_id: '22.04' } },
      tools: { bwrap: 'bubblewrap 0.6.1', strace: 'strace -- version 5.16' },
      sandbox: { runner: 'bwrap --unshare-all + strace -f', traced_syscalls: ['openat', 'connect'] },
      options: { profile: 'dsh@0.2.x', load_timeout_ms: 20000, concurrency: 3 },
      started_at: '2026-12-25T00:00:00.000Z',
    },
    ...over,
  };
}

const FORBIDDEN = [
  /\btop safe\b/i, /\bsafe plugins?\b/i, /\bunsafe\b/i, /\btrusted plugins?\b/i,
  /\brecommended\b/i, /\bcertified\b/i, /\bwhitelist\b/i, /\bmalicious\b/i,
  /\brisk score\b/i, /\btrust score\b/i,
];

test('dataset: entries carry evidence_sha256/scanner/reproduce; manifest reconciles', () => {
  const batch = tmpdir(), out = tmpdir();
  fs.writeFileSync(path.join(batch, 'a.json'), JSON.stringify(ev('dsh-a', '1.0.0')));
  fs.writeFileSync(path.join(batch, 'b.json'), JSON.stringify(ev('dsh-b', '2.0.0', {
    coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' },
  })));
  const r = buildDataset({ batchDir: batch, outDir: out, date: '2026-12-25', subset: 'gate' });
  assert.equal(r.index.total, r.index.entries.length);
  assert.equal(r.index.judgeable, 1);
  for (const e of r.index.entries) {
    const text = fs.readFileSync(path.join(out, '2026-12-25', e.file), 'utf8');
    assert.equal(e.evidence_sha256, sha256Text(text), `${e.file} sha mismatch`);
    assert.equal(e.scanner_commit, 'deadbeefcafe');
    assert.match(e.reproduce || '', /dsh-observed scan/);
  }
  assert.deepEqual(r.index.scanner_commits, ['deadbeefcafe']);
  const manifestText = fs.readFileSync(path.join(out, '2026-12-25', 'evidence-manifest.txt'), 'utf8');
  assert.equal(r.index.evidence_manifest.manifest_sha256, sha256Text(manifestText));
  assert.equal(r.index.evidence_manifest.count, 2);

  // refresh is idempotent over the published files (no evidence bytes change)
  const before = fs.readFileSync(path.join(out, '2026-12-25', r.index.entries[0].file), 'utf8');
  const idx2 = refreshDatasetIndex(out, '2026-12-25');
  assert.equal(idx2.evidence_manifest.manifest_sha256, r.index.evidence_manifest.manifest_sha256);
  assert.equal(fs.readFileSync(path.join(out, '2026-12-25', r.index.entries[0].file), 'utf8'), before);
});

test('site links use the project Pages prefix (/dsh-observed/)', () => {
  const batch = tmpdir(), data = tmpdir(), site = tmpdir();
  fs.writeFileSync(path.join(batch, 'a.json'), JSON.stringify(ev('dsh-a', '1.0.0')));
  buildDataset({ batchDir: batch, outDir: data, date: '2026-12-25', subset: 'gate' });
  buildSite({ dataDir: data, outDir: site });
  for (const f of [path.join(site, 'index.html'), path.join(site, 'leaderboard', 'index.html'), path.join(site, 'p', 'dsh-a_1.0.0', 'index.html')]) {
    const html = fs.readFileSync(f, 'utf8');
    assert.ok(html.includes('href="/dsh-observed/leaderboard/"'), `${f}: Pages-prefixed coverage index link`);
    assert.ok(!/href="\/(?!dsh-observed\/|https?:)/.test(html), `${f}: no root-absolute site links`);
  }
});

test('leaderboard + site: header names commit, disclaimer verbatim, no verdict language', () => {
  const batch = tmpdir(), data = tmpdir(), site = tmpdir();
  fs.writeFileSync(path.join(batch, 'a.json'), JSON.stringify(ev('dsh-a', '1.0.0')));
  fs.writeFileSync(path.join(batch, 'b.json'), JSON.stringify(ev('dsh-b', '2.0.0', {
    coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' },
  })));
  buildDataset({ batchDir: batch, outDir: data, date: '2026-12-25', subset: 'gate' });
  const lb = buildLeaderboard({ dataDir: data });
  assert.equal(lb.disclaimer, BOARD_DISCLAIMER);
  assert.deepEqual(lb.source.scanner_commits, ['deadbeefcafe']);
  assert.equal(lb.summary.failed_to_scan, 1);
  assert.equal(lb.summary.top_unjudgeable_reasons[0].reason, 'ERR_MODULE_NOT_FOUND');

  buildSite({ dataDir: data, outDir: site });
  const board = fs.readFileSync(path.join(site, 'leaderboard', 'index.html'), 'utf8');
  assert.ok(board.includes(BOARD_DISCLAIMER), 'disclaimer must appear verbatim');
  assert.match(board, /Coverage index/);
  assert.ok(!/<th>#<\/th>/.test(board), 'no ordinal rank column');
  assert.match(board, /deadbeefcafe/);
  assert.match(board, /Failed to scan/);
  assert.match(board, /ERR_MODULE_NOT_FOUND/);
  const pageA = fs.readFileSync(path.join(site, 'p', 'dsh-a_1.0.0', 'index.html'), 'utf8');
  assert.match(pageA, /Provenance:/);
  assert.match(pageA, /deadbeefcafe/);

  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
  for (const f of walk(site).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(f, 'utf8');
    for (const re of FORBIDDEN) assert.ok(!re.test(html), `${f} matches forbidden ${re}`);
  }
});
