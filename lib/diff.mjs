// M2 version diff: two evidence@1 objects -> behavioral change summary.
// Descriptive only (DESIGN §2): lists added/removed observations and registration
// surface changes. Never a verdict. `drift` is a size measure, not a risk score.
import fs from 'node:fs';

export function loadEvidence(file) {
  const ev = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (ev?.schema !== 'dsh-observed/evidence@1') throw new Error(`${file}: not dsh-observed/evidence@1`);
  return ev;
}

// Normalize volatile path segments so identical behavior across runs
// (npm debug logs carry per-run timestamps) does not diff as churn.
export function normalizeObsPath(p) {
  if (!p) return p;
  return String(p)
    .replace(/\/_logs\/[^/]+-debug-0\.log$/, '/_logs/*-debug-0.log')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:._-]+Z/g, '<ts>')
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/g, '<ts>');
}

function obsMap(ev) {
  const m = new Map();
  for (const o of ev.observations || []) {
    const p = normalizeObsPath(o.path);
    const key = `${o.kind}|${o.phase}|${p}|${o.verdict ?? ''}`;
    const prev = m.get(key);
    if (prev) prev.count += o.count ?? 1;
    else m.set(key, { kind: o.kind, phase: o.phase, path: p, verdict: o.verdict ?? null, count: o.count ?? 1 });
  }
  return m;
}

function setDiff(a, b) {
  const sa = new Set(a || []), sb = new Set(b || []);
  return {
    added: [...sb].filter((x) => !sa.has(x)).sort(),
    removed: [...sa].filter((x) => !sb.has(x)).sort(),
    common: [...sa].filter((x) => sb.has(x)).sort(),
  };
}

function toolsOf(ev) { return [...new Set([...(ev.l1?.tools || []), ...(ev.l2?.tools_registered || [])])]; }
function eventsOf(ev) { return [...new Set([...(ev.l1?.events || []), ...(ev.l2?.events_registered || [])])]; }

export function diffEvidence(a, b) {
  if (!a || !b) throw new Error('diffEvidence: two evidence objects required');
  const ma = obsMap(a), mb = obsMap(b);
  const added = [], removed = [], countChanged = [];
  let common = 0;
  for (const [k, vb] of mb) {
    const va = ma.get(k);
    if (!va) added.push(vb);
    else { common++; if (va.count !== vb.count) countChanged.push({ ...vb, from: va.count, to: vb.count }); }
  }
  for (const [k, va] of ma) if (!mb.has(k)) removed.push(va);
  const byKey = (x, y) => String(x.kind + x.phase + x.path).localeCompare(String(y.kind + y.phase + y.path));
  added.sort(byKey); removed.sort(byKey); countChanged.sort(byKey);
  const union = ma.size + added.length; // distinct keys in either

  const phases = {};
  const phaseNames = new Set([...(a.phases || []), ...(b.phases || [])].map((p) => p.name));
  for (const name of phaseNames) {
    const pa = (a.phases || []).find((p) => p.name === name) || null;
    const pb = (b.phases || []).find((p) => p.name === name) || null;
    phases[name] = { from: pa, to: pb, changed: JSON.stringify(pa) !== JSON.stringify(pb) };
  }

  const changed = added.length > 0 || removed.length > 0 || countChanged.length > 0
    || (a.canary?.touched ?? 0) !== (b.canary?.touched ?? 0)
    || JSON.stringify(toolsOf(a)) !== JSON.stringify(toolsOf(b))
    || JSON.stringify(eventsOf(a)) !== JSON.stringify(eventsOf(b));
  // Two empty runs are NOT evidence of unchanged behavior.
  const comparability = (!ma.size && !mb.size && !toolsOf(a).length && !toolsOf(b).length)
    ? 'both_runs_no_observations'
    : ((a.coverage?.judgeable || b.coverage?.judgeable) ? 'at_least_one_judgeable' : 'neither_judgeable');

  return {
    schema: 'dsh-observed/diff@1',
    package: b.package ?? a.package ?? null,
    same_package: a.package === b.package,
    from: { package: a.package, version: a.version ?? null, tarball_sha256: a.tarball_sha256 ?? null, generated_at: a.generated_at ?? null },
    to: { package: b.package, version: b.version ?? null, tarball_sha256: b.tarball_sha256 ?? null, generated_at: b.generated_at ?? null },
    changed,
    comparability,
    drift: {
      distinct_observations_from: ma.size,
      distinct_observations_to: mb.size,
      added: added.length,
      removed: removed.length,
      count_changed: countChanged.length,
      common,
      // fraction of the union that changed; size measure only, not a score
      rate: union ? (added.length + removed.length) / union : 0,
    },
    observations: { added, removed, count_changed: countChanged },
    canary: {
      from_touched: a.canary?.touched ?? 0, to_touched: b.canary?.touched ?? 0,
      from_paths: a.canary?.touched_paths || [], to_paths: b.canary?.touched_paths || [],
      paths: setDiff(a.canary?.touched_paths, b.canary?.touched_paths),
    },
    network: {
      from_attempts: (a.network?.attempts || []).length, to_attempts: (b.network?.attempts || []).length,
      from_execs: a.network?.execs || [], to_execs: b.network?.execs || [],
    },
    registration_surface: {
      tools: setDiff(toolsOf(a), toolsOf(b)),
      events: setDiff(eventsOf(a), eventsOf(b)),
      injects: setDiff(a.l1?.injects, b.l1?.injects),
      service_calls: setDiff(a.l1?.service_calls, b.l1?.service_calls),
    },
    l2: {
      from: a.l2?.invoke ? { attempted_tools: a.l2.invoke.attempted_tools ?? 0, succeeded_tools: a.l2.invoke.succeeded_tools ?? 0, attempted_events: a.l2.invoke.attempted_events ?? 0, succeeded_events: a.l2.invoke.succeeded_events ?? 0 } : null,
      to: b.l2?.invoke ? { attempted_tools: b.l2.invoke.attempted_tools ?? 0, succeeded_tools: b.l2.invoke.succeeded_tools ?? 0, attempted_events: b.l2.invoke.attempted_events ?? 0, succeeded_events: b.l2.invoke.succeeded_events ?? 0 } : null,
    },
    coverage: { from: a.coverage ?? null, to: b.coverage ?? null },
    phases,
    note: 'Descriptive diff only: added/removed observations between two sandbox runs. Identical runs can differ (timing, ordering); see reproduce commands in each evidence file.',
  };
}

export function formatDiff(d) {
  const lines = [
    `${d.package}: ${d.from.version ?? '?'} -> ${d.to.version ?? '?'}${d.same_package ? '' : '  [WARNING: different packages]'}`,
    `  changed: ${d.changed}${d.comparability === 'both_runs_no_observations' ? ' (NOT comparable: both runs recorded no observations — this is not evidence of unchanged behavior)' : ''} · drift added=${d.drift.added} removed=${d.drift.removed} count_changed=${d.drift.count_changed} common=${d.drift.common} rate=${d.drift.rate.toFixed(3)}`,
    `  canary touched: ${d.canary.from_touched} -> ${d.canary.to_touched}${d.canary.paths.added.length ? ' added-paths=' + d.canary.paths.added.join(',') : ''}${d.canary.paths.removed.length ? ' removed-paths=' + d.canary.paths.removed.join(',') : ''}`,
    `  network attempts: ${d.network.from_attempts} -> ${d.network.to_attempts}`,
    `  tools: +[${d.registration_surface.tools.added.join(',')}] -[${d.registration_surface.tools.removed.join(',')}] · events: +[${d.registration_surface.events.added.join(',')}] -[${d.registration_surface.events.removed.join(',')}]`,
  ];
  for (const o of d.observations.added) lines.push(`  + [${o.phase}] ${o.kind} ${o.path} x${o.count}`);
  for (const o of d.observations.removed) lines.push(`  - [${o.phase}] ${o.kind} ${o.path} x${o.count}`);
  for (const o of d.observations.count_changed) lines.push(`  ~ [${o.phase}] ${o.kind} ${o.path} x${o.from}->x${o.to}`);
  return lines.join('\n');
}
