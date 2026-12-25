// Row lifecycle (DATASET.md "Immutability and corrections").
//
// A published evidence file is never edited in place. Corrections happen at
// the index level by stamping the entry with a lifecycle record:
//
//   entry.lifecycle = {
//     status: 'active' | 'superseded' | 'retracted',
//     reason: string | null,                 // why retracted / superseded, if given
//     superseded_by: { date, file, spec } | null,
//     superseded_at: ISO | null,
//     retracted_at: ISO | null,
//   }
//
// Semantics:
// - retracted rows are withdrawn as evidence: excluded from every count,
//   axis and the allowlist (listed separately for transparency). The raw
//   evidence file stays on disk untouched; the index is the correction.
// - superseded rows stay visible in their own date's board (a dated board is
//   a historical record) but carry a pointer to the newer row that replaces
//   them, so a reader following `data/index.json` latest never has to guess.
// - rows without a lifecycle field (every dataset before this module) are
//   normalized to active on read; absence is stated, never guessed.
import fs from 'node:fs';
import path from 'node:path';

export const LIFECYCLE_STATUSES = ['active', 'superseded', 'retracted'];

export function defaultLifecycle() {
  return { status: 'active', reason: null, superseded_by: null, superseded_at: null, retracted_at: null };
}

/** Normalize any entry (legacy rows have no lifecycle) to a lifecycle record. */
export function lifecycleOf(entry) {
  const lc = entry?.lifecycle;
  if (!lc || typeof lc !== 'object' || !LIFECYCLE_STATUSES.includes(lc.status)) return defaultLifecycle();
  return {
    status: lc.status,
    reason: lc.reason ?? null,
    superseded_by: lc.superseded_by ?? null,
    superseded_at: lc.superseded_at ?? null,
    retracted_at: lc.retracted_at ?? null,
  };
}

export function isRetracted(entry) {
  return lifecycleOf(entry).status === 'retracted';
}

export function isSuperseded(entry) {
  return lifecycleOf(entry).status === 'superseded';
}

function indexPath(dataDir, date) {
  return path.join(dataDir, date, 'index.json');
}

export function readIndexStrict(dataDir, date) {
  if (!date) throw new Error('lifecycle: --date required');
  const p = indexPath(dataDir, date);
  if (!fs.existsSync(p)) throw new Error(`dataset not found: ${p}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeIndex(dataDir, date, index) {
  const p = indexPath(dataDir, date);
  fs.writeFileSync(p, JSON.stringify(index, null, 2) + '\n');
  return p;
}

function findEntry(index, spec) {
  const hits = (index.entries || []).filter((e) => e.spec === spec);
  if (!hits.length) throw new Error(`spec not found in ${index.date}: ${spec}`);
  if (hits.length > 1) throw new Error(`spec appears ${hits.length} times in ${index.date}: ${spec} (ambiguous)`);
  return hits[0];
}

function findRow(dataDir, date, spec) {
  const index = readIndexStrict(dataDir, date);
  const entry = findEntry(index, spec);
  return { index, entry };
}

/**
 * Mark one row superseded by a row in a newer dataset. The replacement row
 * must exist (same spec) in the target date. Retracted rows cannot be
 * superseded (restore them first) — a retraction is a stronger statement.
 */
export function supersedeRow(opt) {
  const { dataDir, date, spec, byDate, reason = null, now = new Date() } = opt;
  if (!byDate) throw new Error('supersede: --by-date required');
  if (byDate === date) throw new Error('supersede: --by-date must differ from --date (same-date replacement is a new date, not a stamp)');
  const { entry: replacement } = findRow(dataDir, byDate, spec);
  if (isRetracted(replacement)) throw new Error(`supersede: replacement row ${spec} in ${byDate} is retracted`);
  const index = readIndexStrict(dataDir, date);
  const entry = findEntry(index, spec);
  const lc = lifecycleOf(entry);
  if (lc.status === 'retracted') throw new Error(`supersede: ${spec} in ${date} is retracted; restore it first`);
  entry.lifecycle = {
    status: 'superseded',
    reason: reason ?? lc.reason,
    superseded_by: { date: byDate, file: replacement.file, spec: replacement.spec },
    superseded_at: now.toISOString(),
    retracted_at: null,
  };
  writeIndex(dataDir, date, index);
  return entry;
}

/** Withdraw a row as evidence. A reason is required: silent disappearance is not a correction. */
export function retractRow(opt) {
  const { dataDir, date, spec, reason, now = new Date() } = opt;
  if (!reason || !String(reason).trim()) throw new Error('retract: --reason required (a retraction without a stated reason is a silent edit)');
  const index = readIndexStrict(dataDir, date);
  const entry = findEntry(index, spec);
  entry.lifecycle = {
    status: 'retracted',
    reason: String(reason).trim(),
    superseded_by: null,
    superseded_at: null,
    retracted_at: now.toISOString(),
  };
  writeIndex(dataDir, date, index);
  return entry;
}

/** Undo a retract/supersede stamp. Corrections to corrections also go through the index. */
export function restoreRow(opt) {
  const { dataDir, date, spec } = opt;
  const index = readIndexStrict(dataDir, date);
  const entry = findEntry(index, spec);
  entry.lifecycle = defaultLifecycle();
  writeIndex(dataDir, date, index);
  return entry;
}

/**
 * Mark every row of `date` superseded where the same spec exists in `byDate`.
 * Used by the weekly rescan so the previous date points at its replacements
 * without a hand-written list. Retracted rows are skipped (reported), active
 * and already-superseded rows are (re)pointed at the newest replacement.
 */
export function autoSupersede(opt) {
  const { dataDir, date, byDate, now = new Date() } = opt;
  if (!byDate || byDate === date) throw new Error('auto-supersede: --by-date must be a different date');
  const index = readIndexStrict(dataDir, date);
  const newer = readIndexStrict(dataDir, byDate);
  const bySpec = new Map((newer.entries || []).map((e) => [e.spec, e]));
  const stampedAt = now.toISOString();
  let superseded = 0;
  const skippedRetracted = [];
  const unmatched = [];
  for (const entry of index.entries || []) {
    const repl = bySpec.get(entry.spec);
    if (!repl) { unmatched.push(entry.spec); continue; }
    if (isRetracted(entry)) { skippedRetracted.push(entry.spec); continue; }
    if (isRetracted(repl)) { skippedRetracted.push(entry.spec); continue; }
    entry.lifecycle = {
      status: 'superseded',
      reason: lifecycleOf(entry).reason,
      superseded_by: { date: byDate, file: repl.file, spec: repl.spec },
      superseded_at: stampedAt,
      retracted_at: null,
    };
    superseded++;
  }
  writeIndex(dataDir, date, index);
  return { date, by_date: byDate, superseded, skipped_retracted: skippedRetracted, unmatched_count: unmatched.length, unmatched: unmatched.slice(0, 20) };
}

/** List non-active rows for a date (or every date under dataDir when date omitted). */
export function listLifecycle(opt) {
  const { dataDir, date = null } = opt;
  let dates;
  if (date) dates = [date];
  else {
    dates = fs.readdirSync(dataDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
      .map((d) => d.name).sort();
  }
  const out = [];
  for (const d of dates) {
    let index;
    try { index = readIndexStrict(dataDir, d); } catch { continue; }
    for (const e of index.entries || []) {
      const lc = lifecycleOf(e);
      if (lc.status !== 'active') out.push({ date: d, spec: e.spec, file: e.file, lifecycle: lc });
    }
  }
  return out;
}
