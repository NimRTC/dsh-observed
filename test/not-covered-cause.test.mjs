// Not covered is one state with several causes. A cause is never a fourth state and
// never a verdict: `undeclared_host_dep` says the plugin imported @deepseek-ai/* host
// packages it never declared, which is why nothing loaded. Runs on any platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bareSpecifier, classifyHostDepDeclaration, classifyNotCovered, hostPackagesPending, NOT_COVERED_CAUSES } from '../lib/scan.mjs';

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
  assert.deepEqual(NOT_COVERED_CAUSES, ['load_not_run', 'patch_only_bundle', 'host_out_of_range', 'undeclared_host_dep', 'missing_package', 'host_contract_mismatch', 'runtime_unsupported', 'platform_unsupported', 'entry_import_failed', 'unstable_between_runs']);
});

// The same cause covers three very different declaration stories, plus one scan gap.
test('host dep declaration: peer / dev / dependency / none are told apart', () => {
  const manifest = {
    peerDependencies: { '@deepseek-ai/schemastery': '^1' },
    devDependencies: { '@deepseek-ai/dsh-settings': '^1' },
    dependencies: { '@deepseek-ai/dsh-tools': '^1' },
    optionalDependencies: { '@deepseek-ai/dsh-web': '^1' },
  };
  const got = classifyHostDepDeclaration([
    '@deepseek-ai/schemastery',
    '@deepseek-ai/dsh-settings',
    '@deepseek-ai/dsh-tools',
    '@deepseek-ai/dsh-web',
    '@deepseek-ai/dsh-commands',
  ], manifest);
  assert.deepEqual(got, {
    '@deepseek-ai/schemastery': 'peer',
    '@deepseek-ai/dsh-settings': 'dev',
    '@deepseek-ai/dsh-tools': 'dependency',
    '@deepseek-ai/dsh-web': 'optional',
    '@deepseek-ai/dsh-commands': 'none',
  });
});

test('host dep declaration tolerates a missing manifest and empty list', () => {
  assert.deepEqual(classifyHostDepDeclaration([], {}), {});
  assert.deepEqual(classifyHostDepDeclaration(['@deepseek-ai/x'], undefined), { '@deepseek-ai/x': 'none' });
});

// Minified bundles make the import regex match English prose; those must never
// become `npm install <phrase>` attempts.
test('bareSpecifier rejects prose and keeps real package names', () => {
  for (const junk of ['wrong credentials', 'no caller\n      ', 'the socket is up as\n   * we speak', '<the real entry>', ' + quoteFileNameIfNeeded(((_c = patch.oldFileName)']) {
    assert.equal(bareSpecifier(junk), null, junk);
  }
  assert.equal(bareSpecifier('zod'), 'zod');
  assert.equal(bareSpecifier('@deepseek-ai/schemastery/lib/index.js'), '@deepseek-ai/schemastery');
  assert.equal(bareSpecifier('./local'), null);
  assert.equal(bareSpecifier('node:fs'), null);
});

// 2026-12-26 sweep of the 105 Not covered rows: two causes were ours, not theirs.
test('a bundle with only a patch file is not a failed load', () => {
  assert.equal(classifyNotCovered({ loadRan: false, loadPhase: null, regPhase: null, hasEntry: false, hasBundlePatch: true }).cause, 'patch_only_bundle');
  assert.equal(classifyNotCovered({ loadRan: false, loadPhase: null, regPhase: null, hasEntry: false, hasBundlePatch: false }).cause, 'load_not_run');
});

test('host API shape mismatch is told apart from a real entry failure', () => {
  const named = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "SyntaxError: The requested module '@deepseek-ai/dsh-tools' does not provide an export named 'x'" },
    regPhase: null,
  });
  assert.equal(named.cause, 'host_contract_mismatch');
  const subpath = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: 'Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath \'./pipeline\' is not defined by "exports" in @deepseek-ai/dsh-tools/package.json' },
    regPhase: null,
  });
  assert.equal(subpath.cause, 'host_contract_mismatch');
  const real = classifyNotCovered({ loadRan: true, loadPhase: { reason: 'SyntaxError: Unexpected identifier' }, regPhase: null });
  assert.equal(real.cause, 'entry_import_failed');
});

// Remaining two classes from the same sweep: newer-language syntax, and an OS the
// plugin does not support. Both are environment facts, not plugin behavior.
test('newer syntax and unsupported platform get their own causes', () => {
  const using = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "SyntaxError: Unexpected identifier 'observation'" },
    regPhase: null,
    usesNewSyntax: true,
  });
  assert.equal(using.cause, 'runtime_unsupported');
  const plainSyntax = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: 'SyntaxError: Unexpected identifier' },
    regPhase: null,
    usesNewSyntax: false,
  });
  assert.equal(plainSyntax.cause, 'entry_import_failed');
  const linux = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: 'exit 1; L1: Error: Unsupported FinShield DSH Unix platform: linux' },
    regPhase: null,
  });
  assert.equal(linux.cause, 'platform_unsupported');
});
// The generic bucket used to be a black box: 39 of the 100 not-covered rows on 2026-12-28.
// Each such row now carries what the error looked like, so the composition is readable
// without claiming whose fault it is.
test('an unattributable import failure records what it looked like', () => {
  const syntax = classifyNotCovered({ loadRan: true, loadPhase: { reason: 'SyntaxError: Unexpected identifier' }, regPhase: null });
  assert.equal(syntax.cause, 'entry_import_failed');
  assert.equal(syntax.import_error_kind, 'syntax_error');
  const subpath = classifyNotCovered({ loadRan: true, loadPhase: { reason: "Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './pipeline' is not defined by \"exports\"" }, regPhase: null });
  assert.equal(subpath.import_error_kind, 'subpath_not_exported');
  const timeout = classifyNotCovered({ loadRan: true, loadPhase: { reason: 'run timed out after 20000ms' }, regPhase: null });
  assert.equal(timeout.import_error_kind, 'timeout');
  const other = classifyNotCovered({ loadRan: true, loadPhase: { reason: 'exit 1 with no detail' }, regPhase: null });
  assert.equal(other.import_error_kind, 'other');
  // A cause that is attributed carries no kind, so the field never sits on a claim.
  const host = classifyNotCovered({ loadRan: true, loadPhase: hostErr, regPhase: null });
  assert.equal(host.import_error_kind, undefined);
});

// Measured 2026-12-28: one row failed on "Cannot find module
// '/tmp/home/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery/lib/index.mjs'"
// and landed in the generic bucket. A host package missing its own file is the host's
// shape, exactly like a missing export.
test('a host package file missing from the profile is host_contract_mismatch', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/home/.dsh/profiles/desktop/node_modules/@deepseek-ai/schemastery/lib/index.mjs' imported from /tmp/pkg/lib/index.js" },
    regPhase: null,
  });
  assert.equal(r.cause, 'host_contract_mismatch');
  assert.deepEqual(r.missing_packages, []);
});

// The other direction of the same error: a subpath the plugin asked for wrongly on a
// non-host dependency is not the host's shape, and must not be filed as one.
test('a third-party subpath error is not filed against the host', () => {
  const r = classifyNotCovered({
    loadRan: true,
    loadPhase: { reason: "Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './deep/thing' is not defined by \"exports\" in /tmp/pkg/node_modules/zod/package.json imported from /tmp/pkg/lib/index.js" },
    regPhase: null,
  });
  assert.equal(r.cause, 'entry_import_failed');
  assert.equal(r.import_error_kind, 'subpath_not_exported');
});
