// M2 static site generator: dataset dir -> site/ (index + /p/<slug>/ + /diff/).
// Three-section evidence pages per DESIGN §6: Observed / Not observed / Not covered.
// No verdicts, no scores. Pure transform over evidence@1 + dataset index files.
import fs from 'node:fs';
import path from 'node:path';
import { safeName, readDatasetIndex } from './dataset.mjs';
import { diffEvidence } from './diff.mjs';
import { buildLeaderboard } from './leaderboard.mjs';

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(1) + '%');

function slugOf(entry) { return safeName(`${entry.package}@${entry.version ?? ''}`); }

function layout(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · dsh-observed</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#111}
table{border-collapse:collapse;width:100%;font-size:.9em}td,th{border:1px solid #ccc;padding:.35rem .5rem;text-align:left;vertical-align:top}
code{background:#f3f3f3;padding:.1rem .3rem;border-radius:3px;white-space:pre-wrap;word-break:break-all}
.notice{border:2px solid #900;padding:.6rem 1rem;background:#fff5f5}section{margin-top:1.5rem}h1{font-size:1.5rem}</style>
</head><body>
<nav><a href="/">dsh-observed</a> · <a href="/leaderboard/">leaderboard</a> · <a href="/diff/">version diffs</a></nav>
${body}
<footer><hr><p>Declaration vs behavior evidence. Facts, never a verdict. Data CC0-1.0, code MIT.</p></footer>
</body></html>
`;
}

function evidencePage(entry, ev) {
  const obs = Array.isArray(ev.observations) ? ev.observations : [];
  const phases = Array.isArray(ev.phases) ? ev.phases : [];
  const byPhase = (p) => obs.filter((o) => o.phase === p);
  const phasesRan = phases.filter((p) => p.ran).map((p) => p.name);
  const phasesNotRan = phases.filter((p) => !p.ran);
  const kinds = [...new Set(obs.map((o) => o.kind))];
  const cite = (o) => `<tr><td>${esc(o.phase)}</td><td>${esc(o.kind)}</td><td><code>${esc(o.path)}</code></td><td>${esc(o.count ?? 1)}</td><td>${esc(o.verdict ?? '')}</td></tr>`;

  const observed = obs.length
    ? `<table><tr><th>phase</th><th>kind</th><th>path</th><th>count</th><th>verdict</th></tr>${obs.map(cite).join('\n')}</table>
<p>Canary credentials touched: ${esc(ev.canary?.touched ?? 0)} of ${esc(ev.canary?.injected ?? 0)} injected${ev.canary?.touched_paths?.length ? ` (${ev.canary.touched_paths.map((p) => `<code>${esc(p)}</code>`).join(', ')})` : ''}.
Network attempts observed: ${esc(ev.network?.attempts?.length ?? 0)}.</p>`
    : `<p>No plugin-attributed observations in the phases that ran.</p>
<p>Canary credentials touched: ${esc(ev.canary?.touched ?? 0)} of ${esc(ev.canary?.injected ?? 0)}. Network attempts observed: ${esc(ev.network?.attempts?.length ?? 0)}.</p>`;

  const notObserved = [
    phasesRan.length ? `Phases that ran: ${phasesRan.map(esc).join(', ')}.` : 'No phase ran to completion.',
    obs.length ? `Kinds not observed beyond ${kinds.map(esc).join(', ')}: none claimed.` : 'No file reads, network attempts, or process spawns were observed in the phases that ran.',
    `Levels reached: ${(ev.coverage?.levels_reached || []).map(esc).join(', ') || 'none'}.`,
  ].map((s) => `<li>${s}</li>`).join('\n');

  const notCovered = [
    ev.coverage?.unjudgeable_reason ? `Unjudgeable: ${esc(ev.coverage.unjudgeable_reason)}.` : null,
    ...phasesNotRan.map((p) => `Phase <code>${esc(p.name)}</code> did not run${p.reason ? `: ${esc(p.reason)}` : ''}.`),
    ev.coverage?.judgeable ? null : 'Coverage below L1 is not reported as a rate anywhere on this site.',
    'Behavior that triggers only under real credentials, real network, specific tools, arguments, or timing is outside this sandbox run.',
  ].filter(Boolean).map((s) => `<li>${s}</li>`).join('\n');

  const phaseRows = phases.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.ran ? 'ran' : 'did not run'}</td><td>${esc(p.exit ?? '-')}</td><td>${esc(p.reason ?? '')}</td></tr>`).join('\n');
  const tools = [...new Set([...(ev.l1?.tools || []), ...(ev.l2?.tools_registered || [])])];
  const events = [...new Set([...(ev.l1?.events || []), ...(ev.l2?.events_registered || [])])];

  const body = `<h1>${esc(entry.package)}@${esc(entry.version ?? '')}</h1>
<p>Evidence generated ${esc(entry.generated_at ?? '')} · host profile <code>${esc(entry.host_profile ?? '')}</code> · tarball sha256 <code>${esc(entry.tarball_sha256 ?? '')}</code></p>
<div class="notice"><strong>Observed / Not observed / Not covered.</strong> This page reports what a sandbox run observed. It is not a safety verdict.</div>
<section><h2>Observed</h2>${observed}
<p>Registered tools: ${tools.length ? tools.map((t) => `<code>${esc(t)}</code>`).join(' ') : 'none captured'} · events: ${events.length ? events.map((t) => `<code>${esc(t)}</code>`).join(' ') : 'none captured'}</p></section>
<section><h2>Not observed</h2><ul>${notObserved}</ul></section>
<section><h2>Not covered</h2><ul>${notCovered}</ul></section>
<section><h2>Phases</h2><table><tr><th>phase</th><th>state</th><th>exit</th><th>reason</th></tr>${phaseRows}</table></section>
<section><h2>Reproduce</h2><p><code>${esc(ev.reproduce ?? '')}</code></p>
<p>Raw evidence: <a href="/data/${esc(entry.date ?? '')}/${esc(entry.file)}"><code>${esc(entry.file)}</code></a></p></section>`;
  return layout(`${entry.package}@${entry.version ?? ''}`, body);
}

export function buildSite(opt) {
  const { dataDir, outDir } = opt;
  if (!dataDir || !outDir) throw new Error('buildSite: dataDir and outDir required');
  const index = readDatasetIndex(dataDir, opt.date);
  const dateDir = path.join(dataDir, index.date);
  const entries = index.entries || [];
  fs.mkdirSync(path.join(outDir, 'p'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'diff'), { recursive: true });

  // copy evidence JSONs so pages can link raw files (data served alongside site)
  const dataOut = path.join(outDir, 'data', index.date);
  fs.mkdirSync(dataOut, { recursive: true });

  let pages = 0;
  const byPkg = new Map();
  for (const e of entries) {
    const withDate = { ...e, date: index.date };
    if (!byPkg.has(e.package)) byPkg.set(e.package, []);
    byPkg.get(e.package).push(withDate);
    const evPath = path.join(dateDir, e.file);
    let ev = null;
    try { ev = JSON.parse(fs.readFileSync(evPath, 'utf8')); } catch { continue; }
    fs.copyFileSync(evPath, path.join(dataOut, e.file));
    const slug = slugOf(e);
    const dir = path.join(outDir, 'p', slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), evidencePage(withDate, ev));
    pages++;
  }

  // diff pages for packages with >=2 versions in this dataset
  const diffLinks = [];
  const cmpVer = (a, b) => {
    const pa = String(a ?? '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    const pb = String(b ?? '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] ?? 0, y = pb[i] ?? 0;
      if (x === y) continue;
      if (typeof x === 'number' && typeof y === 'number') return x - y;
      return String(x).localeCompare(String(y));
    }
    return 0;
  };
  for (const [pkg, vers] of byPkg) {
    const sorted = [...vers].sort((a, b) => cmpVer(a.version, b.version));
    for (let i = 1; i < sorted.length; i++) {
      const a = JSON.parse(fs.readFileSync(path.join(dateDir, sorted[i - 1].file), 'utf8'));
      const b = JSON.parse(fs.readFileSync(path.join(dateDir, sorted[i].file), 'utf8'));
      const d = diffEvidence(a, b);
      const dslug = `${safeName(pkg)}-${safeName(sorted[i - 1].version)}-to-${safeName(sorted[i].version)}`;
      const dir = path.join(outDir, 'diff', dslug);
      fs.mkdirSync(dir, { recursive: true });
      const rows = [
        ...d.observations.added.map((o) => `<tr><td>+</td><td>${esc(o.phase)}</td><td>${esc(o.kind)}</td><td><code>${esc(o.path)}</code></td><td>${esc(o.count)}</td></tr>`),
        ...d.observations.removed.map((o) => `<tr><td>-</td><td>${esc(o.phase)}</td><td>${esc(o.kind)}</td><td><code>${esc(o.path)}</code></td><td>${esc(o.count)}</td></tr>`),
        ...d.observations.count_changed.map((o) => `<tr><td>~</td><td>${esc(o.phase)}</td><td>${esc(o.kind)}</td><td><code>${esc(o.path)}</code></td><td>${esc(o.from)} -&gt; ${esc(o.to)}</td></tr>`),
      ].join('\n');
      const body = `<h1>${esc(pkg)}: ${esc(sorted[i - 1].version)} -&gt; ${esc(sorted[i].version)}</h1>
<p>Changed: ${esc(d.changed)} · added ${esc(d.drift.added)} · removed ${esc(d.drift.removed)} · count changed ${esc(d.drift.count_changed)} · common ${esc(d.drift.common)}</p>
<p>Canary touched: ${esc(d.canary.from_touched)} -&gt; ${esc(d.canary.to_touched)} · network attempts: ${esc(d.network.from_attempts)} -&gt; ${esc(d.network.to_attempts)}</p>
${rows ? `<table><tr><th></th><th>phase</th><th>kind</th><th>path</th><th>count</th></tr>${rows}</table>` : '<p>No observation differences.</p>'}
<p><a href="/p/${esc(slugOf(sorted[i]))}/">evidence (to)</a> · <a href="/p/${esc(slugOf(sorted[i - 1]))}/">evidence (from)</a></p>`;
      fs.writeFileSync(path.join(dir, 'index.html'), layout(`${pkg} diff`, body));
      diffLinks.push({ pkg, from: sorted[i - 1].version, to: sorted[i].version, href: `/diff/${dslug}/`, changed: d.changed });
    }
  }

  const rows = entries.map((e) => `<tr><td><a href="/p/${esc(slugOf(e))}/">${esc(e.package)}</a></td><td>${esc(e.version ?? '')}</td><td>${e.judgeable ? 'yes' : 'no'}</td><td>${(e.levels_reached || []).map(esc).join(',')}</td><td>${esc(e.observations)}</td><td>${esc(e.canary_touched)}</td><td>${esc(e.network_attempts)}</td></tr>`).join('\n');
  const indexBody = `<h1>dsh-observed — evidence dataset</h1>
<div class="notice"><strong>Observed / Not observed / Not covered.</strong> Coverage is published, including when it is embarrassing. No verdicts, no composite scores.</div>
<section><h2>Dataset ${esc(index.date)}${index.subset ? ` · subset <code>${esc(index.subset)}</code>` : ''}</h2>
<ul>
<li>Total: ${esc(index.total)} · judgeable: ${esc(index.judgeable)} (${pct(index.judgeable_rate)}, Wilson95 ${pct(index.judgeable_wilson95?.[0])}–${pct(index.judgeable_wilson95?.[1])})</li>
<li>Reached L1: ${esc(index.reached_L1)} (${pct(index.L1_rate)}) · reached L2: ${esc(index.reached_L2)} (${pct(index.L2_rate)})</li>
<li>Packages touching canary credentials: ${esc(index.packages_with_canary_touch?.join(', ') || 'none')}</li>
<li>Packages with network attempts: ${esc(index.packages_with_network?.join(', ') || 'none')}</li>
</ul>
<table><tr><th>package</th><th>version</th><th>judgeable</th><th>levels</th><th>observations</th><th>canary</th><th>network</th></tr>
${rows}
</table></section>
<section><h2>Leaderboard</h2><p><a href="/leaderboard/">First-round leaderboard (three axes, never composited)</a> — coverage / evidence density / version history over this dataset.</p></section>
<section><h2>Version diffs</h2>${diffLinks.length ? `<ul>${diffLinks.map((d) => `<li><a href="${esc(d.href)}">${esc(d.pkg)} ${esc(d.from)} -&gt; ${esc(d.to)}</a> (changed: ${esc(d.changed)})</li>`).join('\n')}</ul>` : '<p>No multi-version pairs in this dataset yet.</p>'}</section>
<section><h2>Data</h2><p>Dataset index: <a href="/data/${esc(index.date)}/index.json"><code>data/${esc(index.date)}/index.json</code></a> (CC0-1.0). Per-package evidence JSON is linked from each evidence page.</p></section>`;
  fs.writeFileSync(path.join(outDir, 'index.html'), layout('evidence dataset', indexBody));
  const diffIndexBody = `<h1>Version diffs</h1>${diffLinks.length ? `<ul>${diffLinks.map((d) => `<li><a href="${esc(d.href)}">${esc(d.pkg)} ${esc(d.from)} -&gt; ${esc(d.to)}</a> (changed: ${esc(d.changed)})</li>`).join('\n')}</ul>` : '<p>No multi-version pairs in this dataset yet. Run <code>dsh-observed diff &lt;a.json&gt; &lt;b.json&gt;</code> on two evidence files to produce one.</p>'}`;
  fs.writeFileSync(path.join(outDir, 'diff', 'index.html'), layout('version diffs', diffIndexBody));
  // also copy dataset index.json under /data/<date>/ for the link above (already copied entries only)
  try { fs.copyFileSync(path.join(dateDir, 'index.json'), path.join(dataOut, 'index.json')); } catch {}

  // Leaderboard page: three axes separately, never composited (DESIGN §2.5).
  let leaderboard = null;
  try {
    leaderboard = buildLeaderboard({ dataDir, date: index.date });
    const covRows = (leaderboard.axes.coverage || []).map((r, i) => `<tr><td>${i + 1}</td><td><a href="/p/${esc(slugOf(r))}/">${esc(r.spec)}</a></td><td>${esc(r.max_level ?? '-')}</td><td>${r.judgeable ? 'yes' : 'no'}</td><td>${esc(r.unjudgeable_reason ?? '')}</td><td>${esc(r.observations)}</td></tr>`).join('\n');
    const evRows = (leaderboard.axes.evidence_density || []).map((r, i) => `<tr><td>${i + 1}</td><td><a href="/p/${esc(slugOf(r))}/">${esc(r.spec)}</a></td><td>${esc(r.observations)}</td><td>${esc(r.canary_touched)}</td><td>${esc(r.network_attempts)}</td><td>${esc(r.max_level ?? '-')}</td></tr>`).join('\n');
    const vhRows = (leaderboard.axes.version_history || []).map((r) => `<tr><td>${esc(r.package)}</td><td>${esc(r.versions_count)}</td><td>${(r.versions || []).map(esc).join(', ')}</td><td>${r.diffs?.length ? r.diffs.map((d) => `<a href="${esc(d.href)}">${esc(d.from)} → ${esc(d.to)}</a> (changed: ${esc(d.changed)})`).join('<br>') : '-'}</td></tr>`).join('\n');
    const lbBody = `<h1>Leaderboard — first round (${esc(index.date)})</h1>
<div class="notice"><strong>Three axes, never composited.</strong> Each axis is a factual sort over one measured quantity from sandbox evidence. There is no total rank, no composite score, and no safety verdict. Unjudgeable rows stay listed with their reason.</div>
<section><h2>Summary</h2><ul>
<li>Total: ${esc(leaderboard.summary.total)} entries · ${esc(leaderboard.summary.packages)} packages · judgeable: ${esc(leaderboard.summary.judgeable)} (${pct(leaderboard.summary.judgeable_rate)}, Wilson95 ${pct(leaderboard.summary.judgeable_wilson95?.[0])}–${pct(leaderboard.summary.judgeable_wilson95?.[1])})</li>
<li>Reached L1: ${esc(leaderboard.summary.reached_L1)} · reached L2: ${esc(leaderboard.summary.reached_L2)}</li>
<li>Packages touching canary credentials: ${esc(leaderboard.summary.packages_with_canary_touch?.join(', ') || 'none')}</li>
<li>Packages with network attempts: ${esc(leaderboard.summary.packages_with_network?.join(', ') || 'none')}</li>
</ul></section>
<section><h2>Axis 1 — Coverage (how deep the run got)</h2><p>Sorted by max level reached (L2 &gt; L1 &gt; L0), then judgeable. This measures sandbox reach, not plugin quality.</p>
<table><tr><th>#</th><th>spec</th><th>max level</th><th>judgeable</th><th>unjudgeable reason</th><th>observations</th></tr>${covRows}</table></section>
<section><h2>Axis 2 — Evidence density (observations recorded)</h2><p>Sorted by plugin-attributed observation count. More observations means more was seen in the phases that ran — not worse, not better.</p>
<table><tr><th>#</th><th>spec</th><th>observations</th><th>canary</th><th>network</th><th>max level</th></tr>${evRows}</table></section>
<section><h2>Axis 3 — Version history (versions in dataset)</h2><p>Sorted by number of versions present for the package, newest first. Diffs link to behavioral version comparisons.</p>
<table><tr><th>package</th><th>versions</th><th>version list</th><th>diffs</th></tr>${vhRows}</table></section>
<section><h2>Data</h2><p>Leaderboard JSON: <a href="/data/${esc(index.date)}/leaderboard.json"><code>data/${esc(index.date)}/leaderboard.json</code></a> (schema <code>dsh-observed/leaderboard@1</code>, CC0-1.0). Dataset index: <a href="/data/${esc(index.date)}/index.json"><code>data/${esc(index.date)}/index.json</code></a>.</p>
<p>Regenerate: <code>dsh-observed leaderboard --data data --date ${esc(index.date)} --out data/${esc(index.date)}/leaderboard.json</code></p></section>`;
    fs.mkdirSync(path.join(outDir, 'leaderboard'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'leaderboard', 'index.html'), layout('leaderboard', lbBody));
    try { fs.writeFileSync(path.join(dataOut, 'leaderboard.json'), JSON.stringify(leaderboard, null, 2) + '\n'); } catch {}
    // link from home
  } catch (e) { leaderboard = null; }

  return { date: index.date, total: entries.length, pages, diffs: diffLinks.length, leaderboard: leaderboard ? 1 : 0, outDir };
}
