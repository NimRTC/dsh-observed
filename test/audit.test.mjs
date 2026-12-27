import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const audit = path.join(here, '..', 'scripts', 'audit.mjs');
const sha256 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

// A one-row dataset that is internally consistent, then the same dataset with one
// deliberate contradiction. The point is not to test numbers, it is to test that the
// checker fails when the rows stop supporting the summary.
function fixture(dir, mutate = () => {}) {
  const dateDir = path.join(dir, 'data', '2026-01-01');
  fs.mkdirSync(dateDir, { recursive: true });
  const evidence = {
    schema: 'dsh-observed/evidence@1',
    package: 'demo-plugin',
    version: '1.0.0',
    spec: 'demo-plugin@1.0.0',
    coverage: { judgeable: true, levels_reached: ['L0', 'L1'] },
    canary: { touched: 0, touched_paths: [] },
    network: {
      attempts: ['127.0.0.53:53'],
      execs: [],
      dns_lookups: ['127.0.0.53:53'],
      target_classes: { dns_resolver: ['127.0.0.53:53'] },
    },
    observations: [],
  };
  const text = JSON.stringify(evidence, null, 2) + '\n';
  fs.writeFileSync(path.join(dateDir, 'demo-plugin_1.0.0.json'), text);
  const entry = {
    package: 'demo-plugin',
    version: '1.0.0',
    spec: 'demo-plugin@1.0.0',
    file: 'demo-plugin_1.0.0.json',
    evidence_sha256: sha256(text),
    judgeable: true,
    levels_reached: ['L0', 'L1'],
    not_covered_cause: null,
    canary_touched: 0,
    canary_plugin_code_touched: 0,
    canary_cli_self_read_paths: [],
    network_attempts: 1,
    network_localhost: 0,
    network_sandbox_dns: 0,
    network_dns_resolver: 1,
    network_other: 0,
    dns_lookups: ['127.0.0.53:53'],
    missing_packages: [],
    host_dep_declaration: null,
  };
  const index = {
    schema: 'dsh-observed/dataset@1',
    date: '2026-01-01',
    subset: 'test',
    total: 1,
    judgeable: 1,
    judgeable_rate: 1,
    reached_L1: 1,
    reached_L2: 0,
    packages_with_canary_touch_count: 0,
    specs_with_canary_touch_count: 0,
    specs_with_canary_plugin_code_touch: 0,
    specs_with_canary_cli_self_read: [],
    packages_with_network_count: 1,
    specs_with_network_count: 1,
    host_dep_declarations: {},
    network_attempt_target_classes: { localhost: 0, sandbox_dns: 0, dns_resolver: 1, specs_with_dns_lookup: 1, other: 0 },
    evidence_manifest: { files: [{ file: 'demo-plugin_1.0.0.json', sha256: sha256(text), spec: 'demo-plugin@1.0.0' }] },
    entries: [entry],
  };
  const leaderboard = {
    schema: 'dsh-observed/leaderboard@1',
    summary: { total: 1, judgeable: 1, not_covered_by_cause: [] },
    by_stratum: { by_stratum: { popular: { rows: 1, judgeable: 1, judgeable_rate: 1 } } },
  };
  mutate(index, leaderboard, evidence, text, dateDir);
  fs.writeFileSync(path.join(dateDir, 'index.json'), JSON.stringify(index, null, 2));
  fs.writeFileSync(path.join(dateDir, 'leaderboard.json'), JSON.stringify(leaderboard, null, 2));
  return dateDir;
}

function run(dateDir) {
  try {
    const out = execFileSync(process.execPath, [audit, '--data', path.join(dateDir, '..'), '--date', path.basename(dateDir)], { encoding: 'utf8' });
    return { code: 0, report: JSON.parse(out) };
  } catch (e) {
    return { code: e.status, report: e.stdout ? JSON.parse(e.stdout) : null };
  }
}

test('audit: a consistent dataset passes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-ok-'));
  const dateDir = fixture(root);
  const r = run(dateDir);
  assert.equal(r.code, 0, JSON.stringify(r.report?.failures));
  assert.equal(r.report.checks_failed, 0);
  assert.equal(r.report.deep_checked, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: a summary count no row supports fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-bad-'));
  const dateDir = fixture(root, (index) => { index.judgeable = 0; });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('judgeable matches rows')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: a resolver attempt with an empty dns_lookups fails (the 2026-12-29 defect)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-dns-'));
  const dateDir = fixture(root, (index) => {
    index.entries[0].dns_lookups = [];
    index.network_attempt_target_classes.specs_with_dns_lookup = 0;
  });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(
    r.report.failures.some((f) => /dns_lookups is non-empty exactly when a resolver was contacted/.test(f))
      || r.report.failures.some((f) => /resolver attempts but empty dns_lookups/.test(f)),
    r.report.failures.join('; '),
  );
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: a leaderboard whose strata do not add up fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-strata-'));
  const dateDir = fixture(root, (index, leaderboard) => { leaderboard.by_stratum.by_stratum.popular.rows = 2; });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('strata totals add up')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});

// 2026-12-29 shipped a row where ~/.docker/config.json was touched and labelled
// plugin_code_touched while the opener was never resolved. The buckets now have to
// partition touched_paths, so the same row cannot pass again.
test('audit: a touched canary path that sits in no opener bucket fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-bucket-'));
  const cy = '/tmp/home/.npmrc';
  const dateDir = fixture(root, (index, lb, evidence, text, dateDir) => {
    const e = index.entries[0];
    e.canary_touched = 1;
    e.canary_touched_paths = [cy];
    e.canary_plugin_code_touched = 1;
    e.canary_plugin_code_touched_paths = [];   // claims a plugin read, lists nothing
    index.specs_with_canary_touch_count = 1;
    index.packages_with_canary_touch_count = 1;
    index.specs_with_canary_plugin_code_touch = ['demo-plugin@1.0.0'];
    const ev = JSON.parse(fs.readFileSync(path.join(dateDir, 'demo-plugin_1.0.0.json'), 'utf8'));
    ev.canary = { touched: 1, touched_paths: [cy], plugin_code_touched: 1, plugin_code_touched_paths: [] };
    const t2 = JSON.stringify(ev, null, 2) + '\n';
    fs.writeFileSync(path.join(dateDir, 'demo-plugin_1.0.0.json'), t2);
    e.evidence_sha256 = sha256(t2);
    index.evidence_manifest.files[0].sha256 = sha256(t2);
  });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('canary opener buckets partition touched paths')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: undetermined is counted apart, never folded into plugin code', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-undet-'));
  const cy = '/tmp/home/.docker/config.json';
  const dateDir = fixture(root, (index, lb, evidence, text, dateDir) => {
    const e = index.entries[0];
    e.canary_touched = 1;
    e.canary_touched_paths = [cy];
    e.canary_plugin_code_touched = 0;
    e.canary_plugin_code_touched_paths = [];
    e.canary_undetermined_paths = [cy];
    index.specs_with_canary_touch_count = 1;
    index.packages_with_canary_touch_count = 1;
    index.specs_with_canary_plugin_code_touch = [];
    index.specs_with_canary_undetermined = ['demo-plugin@1.0.0'];
    const ev = JSON.parse(fs.readFileSync(path.join(dateDir, 'demo-plugin_1.0.0.json'), 'utf8'));
    ev.canary = { touched: 1, touched_paths: [cy], plugin_code_touched: 0, plugin_code_touched_paths: [], undetermined_paths: [cy] };
    const t2 = JSON.stringify(ev, null, 2) + '\n';
    fs.writeFileSync(path.join(dateDir, 'demo-plugin_1.0.0.json'), t2);
    e.evidence_sha256 = sha256(t2);
    index.evidence_manifest.files[0].sha256 = sha256(t2);
  });
  const r = run(dateDir);
  assert.equal(r.code, 0, JSON.stringify(r.report?.failures));
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: an unattributable row without import_error_kind fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-kind-'));
  const dateDir = fixture(root, (index, lb, ev) => {
    index.entries[0].judgeable = false;
    index.entries[0].not_covered_cause = 'entry_import_failed';
    index.judgeable = 0;
    index.judgeable_rate = 0;
    delete index.entries[0].import_error_kind;
    index.entry_import_failed_by_kind = {};
    ev.coverage = { judgeable: false, levels_reached: [] };
  });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('every entry_import_failed row carries import_error_kind')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: import_error_kind totals that rows do not support fail', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-kind2-'));
  const dateDir = fixture(root, (index, lb, ev) => {
    index.entries[0].judgeable = false;
    index.entries[0].not_covered_cause = 'entry_import_failed';
    index.entries[0].import_error_kind = 'syntax_error';
    index.judgeable = 0;
    index.judgeable_rate = 0;
    index.entry_import_failed_by_kind = { syntax_error: 3 };
    ev.coverage = { judgeable: false, levels_reached: [] };
  });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('entry_import_failed_by_kind matches rows')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});

test('audit: a host package missing without a declaration fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-hostgap-'));
  const dateDir = fixture(root, (index) => {
    index.entries[0].not_covered_cause = 'undeclared_host_dep';
    index.entries[0].missing_packages = ['@deepseek-ai/dsh-tools', '@deepseek-ai/cordis'];
    index.entries[0].host_dep_declaration = { '@deepseek-ai/dsh-tools': 'peer' };
    index.host_dep_declarations = { peer: 1 };
  });
  const r = run(dateDir);
  assert.equal(r.code, 1);
  assert.ok(r.report.failures.some((f) => f.startsWith('every missing host package is declared')), r.report.failures.join('; '));
  fs.rmSync(root, { recursive: true, force: true });
});
