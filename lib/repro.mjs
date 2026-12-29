// Reproducibility double-run gate.
//
// A dataset row is not required to be byte-identical on re-run —
// generated_at, provenance timings and phase durations legitimately move.
// Two classes of field differ in what a mismatch means:
//
//   verdict fields   tarball_sha256, host_pin, judgeable, levels_reached
//     A difference here means the row's *claim* is not reproducible. Blocks.
//
//   behaviour fields canary touched count + paths, network attempts + classes
//     A difference here means the row's behaviour depends on its surroundings
//     (a marketplace plugin that reads ~/.npmrc only when its index fetch
//     succeeded, for instance). The claim is withdrawn for that row rather
//     than asserted, because a canary hit we cannot reproduce is not evidence
//     about the plugin — it is evidence about the run. Budgeted, not blocking.
//
// observations[] counts are reported as soft diffs: a plugin can legitimately
// touch one extra own-state file depending on timing, and that must be
// visible without blocking a release on noise.
//
// pickReproSample chooses the re-run set: every canary/network row (rare and
// load-bearing), a systematic slice of unjudgeable rows, and a systematic
// slice of the rest — per stratum when selection.json is present, so the
// head/mid/tail of each stratum is covered, not just the famous packages.
import fs from 'node:fs';
import path from 'node:path';

function readEvidenceDir(dir) {
  if (!fs.existsSync(dir)) throw new Error(`evidence dir not found: ${dir}`);
  const bySpec = new Map();
  const skipped = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    if (f === 'summary.json' || f === 'index.json' || f === 'leaderboard.json') continue;
    let ev;
    try { ev = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { skipped.push({ file: f, reason: `invalid JSON: ${e.message}` }); continue; }
    if (ev?.schema !== 'dsh-observed/evidence@1' || !ev.package) { skipped.push({ file: f, reason: `not evidence@1 (schema=${ev?.schema ?? 'missing'})` }); continue; }
    const spec = ev.spec ?? `${ev.package}@${ev.version ?? ''}`;
    if (bySpec.has(spec)) { skipped.push({ file: f, reason: `duplicate ${spec}` }); continue; }
    bySpec.set(spec, ev);
  }
  return { bySpec, skipped };
}

function networkClasses(ev) {
  const attempts = Array.isArray(ev.network?.attempts) ? ev.network.attempts : [];
  const classes = { localhost: 0, sandbox_dns: 0, dns_resolver: 0, other: 0 };
  for (const t of attempts) {
    const s = String(typeof t === 'string' ? t : (t?.target ?? t));
    if (/^10\.255\.255\.254:/.test(s)) classes.sandbox_dns++;
    else if (/:53$/.test(s)) classes.dns_resolver++;
    else if (/^(127\.|::1|\[::1\]|localhost)/.test(s)) classes.localhost++;
    else classes.other++;
  }
  return { count: attempts.length, classes };
}

function verdictFields(ev) {
  return {
    tarball_sha256: ev.tarball_sha256 ?? null,
    // Host the row was measured against (2026-12-30+). A row that sees a different
    // host between the two runs is a hard mismatch even when the package itself is
    // byte-identical: the verdict then describes the host, not the plugin. This is
    // exactly what hard-failed the 2026-12-30 gate.
    host_pin: {
      host: ev.provenance?.host_pin?.host ?? null,
      packages: Object.entries(ev.provenance?.host_pin?.packages || {}).sort(),
      out_of_range: (ev.provenance?.host_pin?.out_of_range || []).map((o) => `${o.name}@${o.pinned}`).sort(),
    },
    judgeable: !!ev.coverage?.judgeable,
  };
}

// Levels are a claim, but a graded one. L2 is the invoke phase: it runs the plugin's
// registered tools against a fake environment, so a timeout or a network call that
// worked once can move a row from L1 to L2 without anything about the package
// changing (2026-12-30: dsh-astro-plan@0.4.37, L1 one run and L2 the next). We do not
// throw the row away for that, and we do not pick the better run either: the asserted
// claim is the intersection of the two runs, and `level_variance` records both.
function levelsOf(ev) {
  return [...(ev.coverage?.levels_reached || [])].sort();
}

// What the row *did*, as opposed to what was concluded about it. A mismatch here
// does not make the verdict wrong; it makes the behaviour unquotable for this row.
function behaviourFields(ev) {
  const n = networkClasses(ev);
  return {
    canary_touched: ev.canary?.touched ?? 0,
    canary_touched_paths: [...(ev.canary?.touched_paths || [])].sort(),
    network_attempts: n.count,
    network_target_classes: n.classes,
  };
}

/**
 * Compare two evidence dirs (batch outputs or two dataset date dirs).
 * @param {{subset?:boolean,maxUnstable?:number}} [opts]
 *   subset: dirB is a re-run sample of dirA, so rows only in A are expected.
 *   maxUnstable: how many rows may have unreproducible behaviour before the
 *     whole run counts as an environment failure. Default 5% of the common
 *     rows, at least 2 (a sample of 36 tolerates 2, a full 1000 tolerates 50).
 * @returns {{a_dir,b_dir,total_a,total_b,common,only_a,only_b,hard_mismatches,unstable,soft_diffs,ok,max_unstable,skipped_a,skipped_b}}
 */
export function compareEvidenceDirs(dirA, dirB, { subset = false, maxUnstable = null } = {}) {
  const A = readEvidenceDir(dirA);
  const B = readEvidenceDir(dirB);
  const only_a = [...A.bySpec.keys()].filter((s) => !B.bySpec.has(s)).sort();
  const only_b = [...B.bySpec.keys()].filter((s) => !A.bySpec.has(s)).sort();
  const hard_mismatches = [];
  const unstable = [];
  const level_variance = [];
  const soft_diffs = [];
  let common = 0;
  for (const spec of [...A.bySpec.keys()].sort()) {
    const b = B.bySpec.get(spec);
    if (!b) continue;
    common++;
    const a = A.bySpec.get(spec);
    const va = verdictFields(a);
    const vb = verdictFields(b);
    for (const field of Object.keys(va)) {
      if (JSON.stringify(va[field]) !== JSON.stringify(vb[field])) {
        hard_mismatches.push({ spec, field, a: va[field], b: vb[field] });
      }
    }
    const la = levelsOf(a);
    const lbv = levelsOf(b);
    if (JSON.stringify(la) !== JSON.stringify(lbv)) {
      level_variance.push({ spec, a: la, b: lbv, asserted: la.filter((l) => lbv.includes(l)) });
    }
    const ba = behaviourFields(a);
    const bb = behaviourFields(b);
    const diffs = [];
    for (const field of Object.keys(ba)) {
      if (JSON.stringify(ba[field]) !== JSON.stringify(bb[field])) {
        diffs.push({ field, a: ba[field], b: bb[field] });
      }
    }
    if (diffs.length) unstable.push({ spec, fields: diffs.map((d) => d.field), diffs });
    const oa = Array.isArray(a.observations) ? a.observations.length : 0;
    const ob = Array.isArray(b.observations) ? b.observations.length : 0;
    if (oa !== ob) soft_diffs.push({ spec, field: 'observations', a: oa, b: ob });
  }
  const budget = Number.isInteger(maxUnstable) ? maxUnstable : Math.max(2, Math.ceil(common * 0.05));
  return {
    a_dir: dirA, b_dir: dirB,
    total_a: A.bySpec.size, total_b: B.bySpec.size, common,
    only_a, only_b, hard_mismatches, unstable, level_variance, soft_diffs,
    max_unstable: budget,
    // subset mode: dirB is a re-run sample of dirA, so rows present only in
    // dirA are expected; rows present only in dirB are still a failure.
    // Unreproducible behaviour is withdrawn per row (cause unstable_between_runs);
    // a level that appears in only one run is cut back to the intersection
    // (level_variance). Both are budgeted: past the budget the run is the suspect.
    ok: hard_mismatches.length === 0 && only_b.length === 0 && (subset || only_a.length === 0)
      && unstable.length <= budget && level_variance.length <= budget,
    skipped_a: A.skipped, skipped_b: B.skipped,
  };
}

function systematic(rows, want) {
  if (want >= rows.length) return [...rows];
  if (want <= 0) return [];
  const step = rows.length / want;
  const out = [];
  for (let i = 0; i < want; i++) out.push(rows[Math.floor(i * step)]);
  return out;
}

/**
 * Pick the double-run sample from a dataset index.
 * @param {{index:object, selection?:object|null, targetTotal?:number}} opt
 * @returns {Array<{spec:string, stratum:string, reason:string}>} deterministic order
 */
export function pickReproSample({ index, selection = null, targetTotal = 36 } = {}) {
  if (!index || !Array.isArray(index.entries)) throw new Error('pickReproSample: dataset index with entries required');
  const entries = index.entries;
  const pkgOf = (spec) => { const at = String(spec).lastIndexOf('@'); return at > 0 ? String(spec).slice(0, at) : String(spec); };

  // Stratum per package, preserving selection (download-rank) order within a stratum.
  const stratumOf = new Map();
  const rankOrder = new Map(); // spec -> position in ranked order
  let pos = 0;
  if (selection?.strata && typeof selection.strata === 'object') {
    for (const [name, list] of Object.entries(selection.strata)) {
      for (const c of list || []) {
        const spec = typeof c === 'string' ? c : c?.spec;
        if (!spec) continue;
        stratumOf.set(pkgOf(spec), name);
        if (!rankOrder.has(spec)) rankOrder.set(spec, pos++);
      }
    }
  }
  const bySpecRank = (a, b) => ((rankOrder.get(a.spec) ?? Number.MAX_SAFE_INTEGER) - (rankOrder.get(b.spec) ?? Number.MAX_SAFE_INTEGER)) || a.spec.localeCompare(b.spec);
  const stratumName = (e) => stratumOf.get(e.package) ?? 'outside_selection';

  const groups = new Map();
  for (const e of entries) {
    const n = stratumName(e);
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(e);
  }

  const picked = new Map(); // spec -> {spec, stratum, reason}
  const add = (e, reason) => { if (!picked.has(e.spec)) picked.set(e.spec, { spec: e.spec, stratum: stratumName(e), reason }); };

  // 1) Forced: every canary/network row goes back on the stand, always.
  for (const e of entries) {
    if ((e.canary_touched ?? 0) > 0) add(e, 'canary_touched');
    else if ((e.network_attempts ?? 0) > 0) add(e, 'network_attempts');
  }
  const forced = picked.size;

  // 2) Per stratum: systematic slice of unjudgeable rows (they are the ones a
  //    second run most plausibly flips), then fill to a proportional share of
  //    the target with a systematic slice of the rest.
  for (const [name, rows] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ranked = [...rows].sort(bySpecRank);
    const quota = Math.max(2, Math.round(targetTotal * (rows.length / entries.length)));
    const unjudgeable = ranked.filter((e) => !e.judgeable && !picked.has(e.spec));
    for (const e of systematic(unjudgeable, Math.min(unjudgeable.length, Math.max(1, Math.ceil(quota * 0.3))))) add(e, 'unjudgeable_sample');
  }

  // 3) Fill remaining budget proportionally from judgeable rows, per stratum.
  let budget = Math.max(0, targetTotal - picked.size);
  for (const [name, rows] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (budget <= 0) break;
    const share = Math.max(0, Math.round(budget * (rows.length / entries.length)));
    const rest = [...rows].sort(bySpecRank).filter((e) => !picked.has(e.spec));
    for (const e of systematic(rest, Math.min(rest.length, share))) { add(e, 'stratified_sample'); budget--; if (budget <= 0) break; }
  }

  const reasonRank = { canary_touched: 0, network_attempts: 1, unjudgeable_sample: 2, stratified_sample: 3 };
  return [...picked.values()].sort((a, b) =>
    a.stratum.localeCompare(b.stratum)
    || (reasonRank[a.reason] - reasonRank[b.reason])
    || ((rankOrder.get(a.spec) ?? Number.MAX_SAFE_INTEGER) - (rankOrder.get(b.spec) ?? Number.MAX_SAFE_INTEGER))
    || a.spec.localeCompare(b.spec))
    .map((r) => ({ ...r, forced: forced > 0 && (r.reason === 'canary_touched' || r.reason === 'network_attempts') }));
}
