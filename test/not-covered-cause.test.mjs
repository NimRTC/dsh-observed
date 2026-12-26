// Not covered is one state with several causes. A cause is never a fourth state and
// never a verdict: `undeclared_host_dep` says the plugin imported @deepseek-ai/* host
// packages it never declared, which is why nothing loaded. Runs on any platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyNotCovered, NOT_COVERED_CAUSES } from '../lib/scan.mjs';

const hostErr = {
  reason: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@deepseek-ai/schemastery' imported from /tmp/pkg/lib/index.js",
};

test('load phase that never ran is load_not_run', () => {
  const r = classifyNotCovered({ loadRan: false, loadPhase: null, regPhase: null });
  assert.equal(r.cause, 'load_not_run');
  assert.deepEqual(r.missing_packages, []);
});

test('only @deepseek-ai imports missing is undeclared_host_dep', () => {
  const r = classifyNotCovered({ loadRan: true, loadPhase: hostErr, regPhase: null });
  assert.equal(r.cause, 'undeclared_host_dep');
  assert.deepEqual(r.missing_packages, ['@deepseek-ai/schemastery']);
});

test('missing-package detail from the L1 register phase is folded into the same row', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: 'no detail' },
    regPhase: { reason: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@deepseek-ai/dsh-scope' imported from /tmp/pkg/node_modules/@deepseek-ai/dsh-tools/lib/index.js" },
  });
  assert.equal(r.cause, 'undeclared_host_dep');
  assert.deepEqual(r.missing_packages, ['@deepseek-ai/dsh-scope']);
});

test('a non-host package missing is missing_package, not undeclared_host_dep', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'zod' imported from /tmp/pkg/lib/index.js" },
    regPhase: null,
  });
  assert.equal(r.cause, 'missing_package');
  assert.deepEqual(r.missing_packages, ['zod']);
});

test('mixed host + third-party missing stays missing_package', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "Cannot find package '@deepseek-ai/dsh-tools'; Cannot find package 'zod'" },
    regPhase: null,
  });
  assert.equal(r.cause, 'missing_package');
  assert.deepEqual(r.missing_packages, ['@deepseek-ai/dsh-tools', 'zod']);
});

test('an import failure that is not a missing package is entry_import_failed', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: 'SyntaxError: Unexpected token' },
    regPhase: null,
  });
  assert.equal(r.cause, 'entry_import_failed');
  assert.deepEqual(r.missing_packages, []);
});

test('the cause list is closed', () => {
  assert.deepEqual(NOT_COVERED_CAUSES, ['load_not_run', 'undeclared_host_dep', 'missing_package', 'entry_import_failed']);
});
