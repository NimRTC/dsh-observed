// M3 allowlist export: filter a dataset index by OBSERVED facts only.
// Inclusion means "this package, at this version, met these mechanical criteria
// in a sandbox run" — it is NOT a safety verdict (DESIGN §2). Exclusion is also
// not a verdict: excluded packages are listed with the criterion they failed,
// which may simply be "not covered" (unjudgeable / below the level floor).
import fs from 'node:fs';
import path from 'node:path';
import { readDatasetIndex } from './dataset.mjs';
import { isRetracted, lifecycleOf } from './lifecycle.mjs';

export const LEVELS = ['L0', 'L1', 'L2'];

export function levelAtLeast(levelsReached, minLevel) {
  const floor = LEVELS.indexOf(minLevel);
  if (floor < 0) throw new Error(`unknown level: ${minLevel} (expected one of ${LEVELS.join(', ')})`);
  return (levelsReached || []).some((l) => LEVELS.indexOf(l) >= floor);
}

/**
 * @param {{dataDir:string, date?:string, minLevel?:string, requireJudgeable?:boolean,
 *          maxCanary?:number, maxNetwork?:number, maxObservations?:number|null}} opt
 */
export function buildAllowlist(opt) {
  const {
    date = null,
    minLevel = 'L1',
    requireJudgeable = true,
    maxCanary = 0,
    maxNetwork = 0,
    maxObservations = null,
  } = opt;
  if (!opt.dataDir) throw new Error('buildAllowlist: dataDir required');
  if (!LEVELS.includes(minLevel)) throw new Error(`unknown level: ${minLevel} (expected one of ${LEVELS.join(', ')})`);
  const index = readDatasetIndex(opt.dataDir, date);

  const criteria = { min_level: minLevel, require_judgeable: requireJudgeable, max_canary_touched: maxCanary, max_network_attempts: maxNetwork, max_observations: maxObservations };
  const included = [];
  const excluded = [];
  const retracted = [];
  for (const e of index.entries || []) {
    // A retracted row is withdrawn as evidence (lib/lifecycle.mjs): it must
    // never be included, and it is reported separately from ordinary
    // exclusions so the audit trail shows why it left.
    if (isRetracted(e)) {
      const lc = lifecycleOf(e);
      retracted.push({
        package: e.package, version: e.version ?? null, spec: e.spec, file: e.file,
        reason: lc.reason, retracted_at: lc.retracted_at,
      });
      continue;
    }
    const reasons = [];
    // A withheld claim cannot be vouched for: the row's behaviour did not reproduce,
    // so "canary_touched 0" would be a claim we cannot support. Excluded, with the reason.
    if (e.claim_withheld) reasons.push('claim withheld: behaviour differed between two runs (unstable_between_runs)');
    if (requireJudgeable && !e.judgeable) reasons.push(`unjudgeable${e.unjudgeable_reason ? `: ${e.unjudgeable_reason}` : ''}`);
    if (!levelAtLeast(e.levels_reached, minLevel)) reasons.push(`below ${minLevel} (reached: ${(e.levels_reached || []).join(',') || 'none'})`);
    if ((e.canary_touched ?? 0) > maxCanary) reasons.push(`canary_touched ${e.canary_touched} > max ${maxCanary}`);
    if ((e.network_attempts ?? 0) > maxNetwork) reasons.push(`network_attempts ${e.network_attempts} > max ${maxNetwork}`);
    if (maxObservations != null && (e.observations ?? 0) > maxObservations) reasons.push(`observations ${e.observations} > max ${maxObservations}`);
    const row = {
      package: e.package, version: e.version ?? null, spec: e.spec,
      file: e.file, tarball_sha256: e.tarball_sha256 ?? null,
      judgeable: !!e.judgeable, levels_reached: e.levels_reached || [],
      // null survives: "not established" must not read as "did not" (2026-12-30+).
      observations: e.observations ?? 0, canary_touched: e.canary_touched ?? null, network_attempts: e.network_attempts ?? 0,
    };
    if (reasons.length) excluded.push({ ...row, exclusion_reasons: reasons });
    else included.push({ ...row, inclusion_reasons: [`meets ${minLevel}+, judgeable=${e.judgeable}, canary_touched=${e.canary_touched ?? 0}<=${maxCanary}, network_attempts=${e.network_attempts ?? 0}<=${maxNetwork}`] });
  }
  included.sort((a, b) => a.spec.localeCompare(b.spec));
  excluded.sort((a, b) => a.spec.localeCompare(b.spec));

  return {
    schema: 'dsh-observed/allowlist@1',
    generated_at: new Date().toISOString(),
    source: { data_dir: opt.dataDir, date: index.date, subset: index.subset ?? null, total: index.total ?? (included.length + excluded.length + retracted.length) },
    criteria,
    // total counts non-retracted rows only, matching the published allowlist
    // definition; retracted rows are listed separately, never silently dropped.
    total: included.length + excluded.length,
    included_count: included.length,
    excluded_count: excluded.length,
    retracted_count: retracted.length,
    included,
    excluded,
    retracted,
    note: 'Mechanical filter over observed sandbox facts, not a safety verdict. Inclusion does not mean safe; exclusion does not mean unsafe — it only means a stated criterion was not met in that run (including not covered). Retracted rows are withdrawn as evidence and listed separately. Re-run the scan to refresh.',
  };
}

export function writeAllowlist(opt, outFile) {
  const allowlist = buildAllowlist(opt);
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(allowlist, null, 2) + '\n');
  }
  return allowlist;
}
