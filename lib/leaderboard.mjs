// First-round leaderboard: three axes, never composited (DESIGN §2.5, §3.3, §5).
// Axis meanings are factual sorts over observed evidence, not scores:
//   coverage           - how deep the sandbox run got (max level reached, judgeable)
//   evidence_density   - how many plugin-attributed observations a run recorded
//   version_history    - how many versions of the package are in the dataset and
//                        whether consecutive versions diffed in observed behavior
// No axis is a safety verdict and there is deliberately no total rank / score field.
import fs from 'node:fs';
import path from 'node:path';
import { safeName, readDatasetIndex, wilson } from './dataset.mjs';
import { diffEvidence } from './diff.mjs';

export const BOARD_DISCLAIMER = `These rows record what dsh-observed observed in a sandbox, for a specific package version, on a specific date. Not observed does not mean "does nothing"; Not covered does not mean "nothing to find". Nothing here is a safety verdict, a certification, or an install recommendation. Reproduce a row before relying on it: docs/TRUST.md.`;

const LEVEL_ORDER = ['L0', 'L1', 'L2'];
export function maxLevel(levelsReached) {
  let best = null;
  for (const l of levelsReached || []) if (LEVEL_ORDER.includes(l) && (best === null || LEVEL_ORDER.indexOf(l) > LEVEL_ORDER.indexOf(best))) best = l;
  return best;
}
export function cmpVersion(a, b) {
  const pa = String(a ?? '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  const pb = String(b ?? '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0, y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return String(x).localeCompare(String(y));
  }
  return String(a ?? '').localeCompare(String(b ?? ''));
}

// A stratified sample cannot be summarized with one pooled rate: the pooled number moves
// whenever the mix of strata moves, so it cannot carry a release-over-release comparison.
// Selection is optional — datasets built before docs/SELECTION.md existed have no
// selection.json, and then no per-stratum table is claimed at all.
function readSelectionStrata(dateDir) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(dateDir, 'selection.json'), 'utf8')); } catch { return null; }
  if (raw?.schema !== 'dsh-observed/selection@1' || !raw.strata || typeof raw.strata !== 'object') return null;
  const pkgOf = (spec) => {
    const at = String(spec).lastIndexOf('@');
    return at > 0 ? String(spec).slice(0, at) : String(spec);
  };
  const map = new Map();
  for (const [name, list] of Object.entries(raw.strata)) {
    for (const c of list || []) {
      const spec = typeof c === 'string' ? c : c?.spec;
      if (spec) map.set(pkgOf(spec), name);
    }
  }
  return map.size ? map : null;
}

export function buildLeaderboard(opt) {
  if (!opt?.dataDir) throw new Error('buildLeaderboard: dataDir required');
  const index = readDatasetIndex(opt.dataDir, opt.date ?? null);
  const dateDir = path.join(opt.dataDir, index.date);
  const entries = index.entries || [];
  const selectionStrata = readSelectionStrata(dateDir);

  const baseRow = (e) => ({
    package: e.package, version: e.version ?? null, spec: e.spec, file: e.file,
    // judgeable == at least L0 imported; it does not imply L1/L2.
    judgeable: !!e.judgeable, levels_reached: e.levels_reached || [], max_level: maxLevel(e.levels_reached),
    unjudgeable_reason: e.unjudgeable_reason ?? null,
    observations: e.observations ?? 0, canary_touched: e.canary_touched ?? 0,
    canary_touched_paths: e.canary_touched_paths || [], canary_touched_by_phase: e.canary_touched_by_phase || null,
    network_attempts: e.network_attempts ?? 0,
    network_localhost: e.network_localhost ?? null, network_sandbox_dns: e.network_sandbox_dns ?? null, network_other: e.network_other ?? null,
    generated_at: e.generated_at ?? null,
    evidence_sha256: e.evidence_sha256 ?? null,
    tarball_sha256: e.tarball_sha256 ?? null,
    scanner_commit: e.scanner_commit ?? e.provenance?.scanner?.git_commit ?? null,
    scanner_version: e.scanner_version ?? e.provenance?.scanner?.version ?? null,
    reproduce: e.reproduce ?? null,
  });

  const coverage = entries.map(baseRow).sort((a, b) =>
    (LEVEL_ORDER.indexOf(b.max_level ?? '') - LEVEL_ORDER.indexOf(a.max_level ?? ''))
    || (Number(b.judgeable) - Number(a.judgeable))
    || a.spec.localeCompare(b.spec));

  const evidence_density = entries.map(baseRow).sort((a, b) =>
    (b.observations - a.observations) || (b.canary_touched - a.canary_touched) || (b.network_attempts - a.network_attempts)
    || a.spec.localeCompare(b.spec));

  const byPkg = new Map();
  for (const e of entries) {
    if (!byPkg.has(e.package)) byPkg.set(e.package, []);
    byPkg.get(e.package).push(e);
  }
  const version_history = [...byPkg.entries()].map(([pkg, vers]) => {
    const sortedAsc = [...vers].sort((a, b) => cmpVersion(a.version, b.version));
    const diffs = [];
    for (let i = 1; i < sortedAsc.length; i++) {
      const load = (en) => JSON.parse(fs.readFileSync(path.join(dateDir, en.file), 'utf8'));
      const d = diffEvidence(load(sortedAsc[i - 1]), load(sortedAsc[i]));
      diffs.push({
        from: sortedAsc[i - 1].version ?? null, to: sortedAsc[i].version ?? null, changed: d.changed, comparability: d.comparability ?? null,
        drift: d.drift,
        href: `/diff/${safeName(pkg)}-${safeName(sortedAsc[i - 1].version)}-to-${safeName(sortedAsc[i].version)}/`,
      });
    }
    const versionsDesc = [...sortedAsc].reverse();
    return {
      package: pkg,
      versions_count: vers.length,
      versions: versionsDesc.map((v) => v.version ?? null),
      latest_version: versionsDesc[0]?.version ?? null,
      latest_generated_at: vers.reduce((m, v) => (v.generated_at && (!m || v.generated_at > m) ? v.generated_at : m), null),
      diffs,
    };
  }).sort((a, b) =>
    (b.versions_count - a.versions_count)
    || String(b.latest_generated_at ?? '').localeCompare(String(a.latest_generated_at ?? ''))
    || a.package.localeCompare(b.package));

  const failedToScan = entries.filter((e) => !e.judgeable).length;
  const topUnjudgeableReasons = [...entries.reduce((map, e) => {
    if (!e.judgeable && e.unjudgeable_reason) map.set(e.unjudgeable_reason, (map.get(e.unjudgeable_reason) || 0) + 1);
    return map;
  }, new Map()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([reason, count]) => ({ reason, count }));

  const byStratum = (() => {
    if (!selectionStrata) return null;
    const buckets = new Map();
    for (const e of entries) {
      const name = selectionStrata.get(e.package) ?? 'outside_selection';
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name).push(e);
    }
    const per = {};
    for (const [name, rows] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const n = rows.length;
      const judgeable = rows.filter((e) => e.judgeable).length;
      per[name] = {
        rows: n,
        packages: new Set(rows.map((e) => e.package)).size,
        judgeable,
        judgeable_rate: n ? judgeable / n : null,
        judgeable_wilson95: n ? wilson(judgeable, n) : null,
        reached_L1: rows.filter((e) => (e.levels_reached || []).includes('L1')).length,
        reached_L2: rows.filter((e) => (e.levels_reached || []).includes('L2')).length,
      };
    }
    return {
      schema: 'dsh-observed/selection@1',
      by_stratum: per,
      note: 'Strata are selection rules, not risk levels. Each stratum is reported with its own denominator and Wilson interval; the pooled judgeable rate is a weighted artifact of the mix and is not comparable across releases. Rows inherit the stratum of their package, so a previous-version row of a selected package counts in the same stratum.',
    };
  })();

  return {
    schema: 'dsh-observed/leaderboard@1',
    generated_at: new Date().toISOString(),
    title: 'Behavior evidence — coverage axis',
    subtitle_axes: ['Observed surface, by phase', 'Version history (diff availability)'],
    disclaimer: BOARD_DISCLAIMER,
    source: { data_dir: opt.dataDir, date: index.date, subset: index.subset ?? null, total: index.total ?? entries.length, scanner_commits: index.scanner_commits || [...new Set(entries.map((e) => e.scanner_commit).filter(Boolean))], scanner_versions: index.scanner_versions || [...new Set(entries.map((e) => e.scanner_version).filter(Boolean))], evidence_manifest_sha256: index.evidence_manifest?.manifest_sha256 ?? null },
    summary: {
      total: index.total ?? entries.length,
      packages: byPkg.size,
      judgeable: index.judgeable ?? null,
      judgeable_rate: index.judgeable_rate ?? null,
      judgeable_wilson95: index.judgeable_wilson95 ?? null,
      reached_L1: index.reached_L1 ?? null,
      reached_L2: index.reached_L2 ?? null,
      reached_L0_only: entries.filter((e) => e.judgeable && (e.levels_reached || []).join(',') === 'L0').length,
      packages_with_judgeable_run: index.packages_with_judgeable_run_count ?? null,
      // *_specs are package@version runs; *_packages are unique package counts.
      specs_with_canary_touch: index.specs_with_canary_touch_count ?? (index.packages_with_canary_touch || []).length,
      packages_with_canary_touch_count: index.packages_with_canary_touch_count ?? null,
      specs_with_network: index.specs_with_network_count ?? (index.packages_with_network || []).length,
      packages_with_network_count: index.packages_with_network_count ?? null,
      network_attempt_target_classes: index.network_attempt_target_classes || null,
      packages_with_canary_touch: index.packages_with_canary_touch || [],
      packages_with_network: index.packages_with_network || [],
      failed_to_scan: failedToScan,
      not_covered: failedToScan,
      top_unjudgeable_reasons: topUnjudgeableReasons,
      scanner_commits: index.scanner_commits || [...new Set(entries.map((e) => e.scanner_commit).filter(Boolean))],
      scanner_versions: index.scanner_versions || [...new Set(entries.map((e) => e.scanner_version).filter(Boolean))],
    },
    axes: { coverage, evidence_density, version_history },
    by_stratum: byStratum,
    note: 'Three axes are shown separately and are never combined into a total rank or score (DESIGN §2.5). Ordering within an axis is a factual sort over one measured quantity; it is not a safety verdict. Not covered / unjudgeable rows stay listed with their reason. Judgeable means at least L0 (entry imported), not L1. Evidence-density counts include a plugin reading its own state files and are not a risk ranking. A diff with comparability=both_runs_no_observations is not evidence of unchanged behavior. This sample is a non-random, declaration-filtered head sample; do not extrapolate rates to the full ecosystem.',
  };
}

export function writeLeaderboard(opt, outFile) {
  const lb = buildLeaderboard(opt);
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(lb, null, 2) + '\n');
  }
  return lb;
}
