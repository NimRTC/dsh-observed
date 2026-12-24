// M2 dataset generator: batch evidence dir -> data/<date>/<pkg>@<ver>.json + index.json
// Pure filesystem transform over evidence@1 files. No scanning here — reuses batch.mjs output.
// Invalid / duplicate / non-evidence files are reported, never silently dropped.
import fs from 'node:fs';
import path from 'node:path';

export function safeName(spec) {
  return String(spec).replace(/[^A-Za-z0-9._-]+/g, '_');
}

export function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n, d = 1 + (z * z) / (2 * n);
  const c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

function todayISO(date) {
  const d = date ? new Date(date + 'T00:00:00Z') : new Date();
  if (Number.isNaN(d.getTime())) throw new Error(`invalid date: ${date}`);
  return d.toISOString().slice(0, 10);
}

function entryFor(ev, file) {
  const attempts = Array.isArray(ev.network?.attempts) ? ev.network.attempts : [];
  const local = [], sandboxDns = [], other = [];
  for (const t of attempts) {
    const s = String(t);
    if (/^10\.255\.255\.254:/.test(s)) sandboxDns.push(s);
    else if (/^(127\.|::1|\[::1\]|localhost)/.test(s)) local.push(s);
    else other.push(s);
  }
  return {
    package: ev.package,
    version: ev.version ?? null,
    spec: ev.spec ?? `${ev.package}@${ev.version ?? ''}`,
    file,
    tarball_sha256: ev.tarball_sha256 ?? null,
    // judgeable means at least L0 (entry imported); it does NOT imply L1.
    judgeable: !!ev.coverage?.judgeable,
    levels_reached: ev.coverage?.levels_reached || [],
    unjudgeable_reason: ev.coverage?.unjudgeable_reason ?? null,
    observations: Array.isArray(ev.observations) ? ev.observations.length : 0,
    canary_touched: ev.canary?.touched ?? 0,
    canary_touched_paths: ev.canary?.touched_paths || [],
    canary_touched_by_phase: ev.canary?.touched_by_phase || null,
    toolchain_canary_touched_paths: ev.canary?.toolchain_touched_paths || [],
    network_attempts: attempts.length,
    network_localhost: local.length,
    network_sandbox_dns: sandboxDns.length,
    network_other: other.length,
    host_profile: ev.host_profile ?? null,
    generated_at: ev.generated_at ?? null,
  };
}

/**
 * Build a dated dataset directory from a batch output directory
 * (or a list of evidence file paths).
 * @param {{batchDir?:string, files?:string[], outDir:string, date?:string, subset?:string}} opt
 */
export function buildDataset(opt) {
  const { outDir, subset = null } = opt;
  if (!outDir) throw new Error('buildDataset: outDir required');
  const date = todayISO(opt.date);
  let filePaths;
  if (opt.files) filePaths = opt.files;
  else if (opt.batchDir) {
    if (!fs.existsSync(opt.batchDir)) throw new Error(`batch dir not found: ${opt.batchDir}`);
    filePaths = fs.readdirSync(opt.batchDir)
      .filter((f) => f.endsWith('.json') && f !== 'summary.json')
      .sort()
      .map((f) => path.join(opt.batchDir, f));
  } else throw new Error('buildDataset: batchDir or files required');

  const dateDir = path.join(outDir, date);
  fs.mkdirSync(dateDir, { recursive: true });

  const entries = [];
  const skipped = []; // {file, reason}
  const seen = new Set();
  for (const fp of filePaths) {
    let ev;
    try { ev = JSON.parse(fs.readFileSync(fp, 'utf8')); }
    catch (e) { skipped.push({ file: path.basename(fp), reason: `invalid JSON: ${e.message}` }); continue; }
    if (ev?.schema !== 'dsh-observed/evidence@1') { skipped.push({ file: path.basename(fp), reason: `not evidence@1 (schema=${ev?.schema ?? 'missing'})` }); continue; }
    if (!ev.package) { skipped.push({ file: path.basename(fp), reason: 'missing package' }); continue; }
    const key = `${ev.package}@${ev.version ?? ''}`;
    if (seen.has(key)) { skipped.push({ file: path.basename(fp), reason: `duplicate ${key}` }); continue; }
    seen.add(key);
    const fname = `${safeName(key)}.json`;
    fs.writeFileSync(path.join(dateDir, fname), JSON.stringify(ev, null, 2) + '\n');
    entries.push(entryFor(ev, fname));
  }

  const n = entries.length;
  const judgeable = entries.filter((e) => e.judgeable).length;
  const atL1 = entries.filter((e) => e.levels_reached.includes('L1')).length;
  const atL2 = entries.filter((e) => e.levels_reached.includes('L2')).length;
  const index = {
    schema: 'dsh-observed/dataset@1',
    generated_at: new Date().toISOString(),
    date,
    subset,
    license: 'CC0-1.0',
    total: n,
    judgeable,
    judgeable_rate: n ? judgeable / n : 0,
    judgeable_wilson95: wilson(judgeable, n),
    reached_L1: atL1,
    L1_rate: n ? atL1 / n : 0,
    L1_wilson95: wilson(atL1, n),
    reached_L2: atL2,
    L2_rate: n ? atL2 / n : 0,
    L2_wilson95: wilson(atL2, n),
    // Specs (package@version runs), NOT unique packages — name kept for
    // backward compatibility; use the *_packages fields for package counts.
    packages_with_canary_touch: entries.filter((e) => e.canary_touched > 0).map((e) => e.spec),
    packages_with_network: entries.filter((e) => e.network_attempts > 0).map((e) => e.spec),
    unique_packages: new Set(entries.map((e) => e.package)).size,
    packages_with_canary_touch_count: new Set(entries.filter((e) => e.canary_touched > 0).map((e) => e.package)).size,
    specs_with_canary_touch_count: entries.filter((e) => e.canary_touched > 0).length,
    packages_with_network_count: new Set(entries.filter((e) => e.network_attempts > 0).map((e) => e.package)).size,
    specs_with_network_count: entries.filter((e) => e.network_attempts > 0).length,
    packages_with_judgeable_run_count: new Set(entries.filter((e) => e.judgeable).map((e) => e.package)).size,
    network_attempt_target_classes: {
      localhost: entries.reduce((s, e) => s + (e.network_localhost || 0), 0),
      sandbox_dns: entries.reduce((s, e) => s + (e.network_sandbox_dns || 0), 0),
      other: entries.reduce((s, e) => s + (e.network_other || 0), 0),
    },
    definitions: {
      judgeable: 'At least one level reached (L0 import succeeded). Judgeable does not imply L1/L2.',
      canary_touch: 'The sandbox process tree opened a planted canary file. Install-phase touches occur inside the declared lifecycle script process tree; toolchain CLI self-reads are recorded separately in toolchain_canary_touched_paths.',
      network_attempt: 'A connect/sendto to the recorded target in the closed sandbox; target class is reported separately and other==0 means no non-local/non-sandbox target was observed.',
      sample: 'Non-random, declaration-filtered head sample; rates describe this sample only and must not be extrapolated to the full ecosystem.',
    },
    skipped,
    entries,
  };
  fs.writeFileSync(path.join(dateDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');

  // Top-level manifest so consumers find the latest dated set without scanning dirs.
  const manifestPath = path.join(outDir, 'index.json');
  let dates = [date];
  try {
    const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (Array.isArray(prev?.dates)) dates = [...new Set([...prev.dates, date])].sort();
  } catch {}
  fs.writeFileSync(manifestPath, JSON.stringify({
    schema: 'dsh-observed/dataset-manifest@1',
    generated_at: index.generated_at,
    license: 'CC0-1.0',
    dates,
    latest: date,
    latest_total: n,
    latest_index: `${date}/index.json`,
  }, null, 2) + '\n');

  return { date, dateDir, index, skipped };
}

/** Read a dated dataset index (falls back to top-level manifest's latest). */
export function readDatasetIndex(outDir, date) {
  let target = date;
  if (!target) {
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    target = manifest.latest;
  }
  return JSON.parse(fs.readFileSync(path.join(outDir, target, 'index.json'), 'utf8'));
}
