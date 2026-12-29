// M2 static site generator: dataset dir -> site/ (index + /p/<slug>/ + /diff/).
// Three-section evidence pages per DESIGN §6: Observed / Not observed / Not covered.
// No verdicts, no scores. Pure transform over evidence@1 + dataset index files.
import fs from 'node:fs';
import path from 'node:path';
import { safeName, readDatasetIndex } from './dataset.mjs';
import { diffEvidence } from './diff.mjs';
import { buildLeaderboard, BOARD_DISCLAIMER } from './leaderboard.mjs';
import { isRetracted, lifecycleOf } from './lifecycle.mjs';

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(1) + '%');

function slugOf(entry) { return safeName(`${entry.package}@${entry.version ?? ''}`); }

export const SITE_BASE = 'https://nimrtc.github.io/dsh-observed/';
// Project Pages live under /dsh-observed/. Root-absolute /leaderboard/ 404s on nimrtc.github.io.
export const SITE_PATH = new URL(SITE_BASE).pathname.replace(/\/+$/, '') || '';
export function pageHref(p) {
  const abs = String(p || '/').startsWith('/') ? String(p) : `/${p}`;
  return SITE_PATH + abs;
}
const DEFAULT_DESC = 'Sandbox runtime evidence for DeepSeek Harness (dsh) plugins: Observed / Not observed / Not covered, every row reproducible with one command. Never a safety verdict.';

// Human label for the machine-readable reason recorded inside Not covered
// (lib/scan.mjs `not_covered_cause`). Kept separate from the raw reason string so a
// reader can group rows at a glance without parsing npm error text.
const NOT_COVERED_LABEL = {
  load_not_run: 'load phase did not run',
  patch_only_bundle: 'config-only bundle (no entry point to load)',
  host_contract_mismatch: 'expects a different @deepseek-ai API version',
  host_out_of_range: 'declares a host version this dataset did not run',
  unstable_between_runs: 'behaviour differed between two runs — no claim made',
  runtime_unsupported: 'needs a newer Node than the scan runtime',
  platform_unsupported: 'does not support this OS',
  undeclared_host_dep: 'needs host-provided @deepseek-ai packages',
  missing_package: 'missing package',
  entry_import_failed: 'entry import failed',
};
const notCoveredLabel = (cause) => NOT_COVERED_LABEL[cause] || null;

// Where the unresolved host package was declared. Shown next to the cause so the
// label is not read as "this plugin declared nothing": peer/dev is the host's job.
const HOST_DEP_DECLARATION_LABEL = {
  peer: 'declared as peer dependency (host provides)',
  dev: 'declared as dev dependency only (host provides)',
  optional: 'declared as optional dependency',
  dependency: 'declared as a regular dependency but did not install in the scan',
  none: 'not declared anywhere (relies on host globals)',
};
function hostDepDeclarationText(map) {
  const entries = Object.entries(map || {});
  if (!entries.length) return '';
  const byStatus = new Map();
  for (const [, status] of entries) byStatus.set(status, (byStatus.get(status) || 0) + 1);
  return [...byStatus.entries()]
    .map(([status, count]) => `${count}× ${HOST_DEP_DECLARATION_LABEL[status] || status}`)
    .join('; ');
}

function layout(title, body, desc = DEFAULT_DESC, path = '') {
  const url = SITE_BASE + path;
  const img = SITE_BASE + 'og.svg';
  return `<!doctype html>
    <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · dsh-observed</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="dsh-observed">
<meta property="og:title" content="${esc(title)} · dsh-observed">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)} · dsh-observed">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#111}
table{border-collapse:collapse;width:100%;font-size:.9em}td,th{border:1px solid #ccc;padding:.35rem .5rem;text-align:left;vertical-align:top}
code{background:#f3f3f3;padding:.1rem .3rem;border-radius:3px;white-space:pre-wrap;word-break:break-all}
.notice{border:2px solid #900;padding:.6rem 1rem;background:#fff5f5}section{margin-top:1.5rem}h1{font-size:1.5rem}</style>
</head><body>
<nav><a href="${esc(pageHref('/'))}">dsh-observed</a> · <a href="${esc(pageHref('/leaderboard/'))}">coverage index</a> · <a href="${esc(pageHref('/diff/'))}">version diffs</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/docs/TRUST.md">trust model</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/REPRODUCIBILITY.md">reproduce a row</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/docs/DISPUTES.md">disputes</a> · <a href="https://github.com/NimRTC/dsh-observed/issues/new?template=evidence-dispute.yml">dispute a row</a></nav>
${body}
<footer><hr><p>Declaration vs behavior evidence. Facts, never a verdict. Data CC0-1.0, code MIT. · <a href="https://github.com/NimRTC/dsh-observed">GitHub</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/docs/TRUST.md">Trust</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/REPRODUCIBILITY.md">Reproducibility</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/docs/DISPUTES.md">Disputes</a> · <a href="https://github.com/NimRTC/dsh-observed/blob/main/docs/ERRATA.md">Errata</a></p></footer>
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

  const canaryByPhase = ev.canary?.touched_by_phase
    ? Object.entries(ev.canary.touched_by_phase).map(([phase, paths]) => `${phase}: ${paths.map((p) => `<code>${esc(p)}</code>`).join(', ')}`).join('; ')
    : '';
  const netClasses = ev.network?.target_classes
    ? Object.entries(ev.network.target_classes).map(([c, ts]) => `${esc(c)}=${esc(ts.length)}`).join(', ')
    : '';
  const canaryOpeners = ev.canary?.cli_self_read_paths?.length
    ? `<br>Opened only by a spawned CLI child, not by plugin code: ${ev.canary.cli_self_read_paths.map((p) => `<code>${esc(p)}</code>${ev.canary.cli_self_read_openers?.[p] ? ` (by ${ev.canary.cli_self_read_openers[p].map((o) => `<code>${esc(o)}</code>`).join(', ')})` : ''}`).join(', ')} — e.g. <code>docker ps</code> loading its own <code>~/.docker/config.json</code>. Recorded apart from plugin-code reads; not a credential use by itself.`
    : '';
  const canaryUndetermined = ev.canary?.undetermined_paths?.length
    ? `<br>Opened by a process the trace could not name: ${ev.canary.undetermined_paths.map((p) => `<code>${esc(p)}</code>${ev.canary.touched_openers?.[p] ? ` (openers: ${Object.entries(ev.canary.touched_openers[p]).map(([o, c]) => o ? `<code>${esc(o)}</code>×${esc(c)}` : `unresolved×${esc(c)}`).join(', ')})` : ''}`).join(', ')}. The opening process never appeared in an <code>execve</code> we recorded, so this is counted as <em>unknown</em>, not as plugin code — we do not turn our own blind spot into a claim about the plugin.`
    : '';
  const canaryPara = `<p>Canary files opened by the sandbox process tree: ${esc(ev.canary?.touched ?? 0)} of ${esc(ev.canary?.injected ?? 0)} injected${ev.canary?.touched_paths?.length ? ` (${ev.canary.touched_paths.map((p) => `<code>${esc(p)}</code>`).join(', ')})` : ''}${Number.isFinite(ev.canary?.plugin_code_touched) ? `; of those, opened by plugin code: ${esc(ev.canary.plugin_code_touched)}` : ''}${canaryByPhase ? `<br>Touched by phase: ${canaryByPhase}. Install-phase touches happen inside the declared lifecycle script process tree and are not, by themselves, proof that plugin code intended to read credentials.` : ''}${canaryOpeners}${canaryUndetermined}${ev.canary?.toolchain_touched_paths?.length ? `<br>Toolchain self-reads (recorded separately, not counted above): ${ev.canary.toolchain_touched_paths.map((p) => `<code>${esc(p)}</code>`).join(', ')} — e.g. npm opening <code>~/.npmrc</code> for its own config.` : ''}.
Network attempts observed: ${esc(ev.network?.attempts?.length ?? 0)}${netClasses ? ` (target classes: ${netClasses})` : ''}.</p>`;
  const observed = obs.length
    ? `<table><tr><th>phase</th><th>kind</th><th>path</th><th>count</th><th>verdict</th></tr>${obs.map(cite).join('\n')}</table>
${canaryPara}`
    : `<p>No plugin-attributed observations in the phases that ran.</p>
${canaryPara}`;

  const notObserved = [
    phasesRan.length ? `Phases that ran: ${phasesRan.map(esc).join(', ')}.` : 'No phase ran to completion.',
    obs.length ? `Kinds not observed beyond ${kinds.map(esc).join(', ')}: none claimed.` : 'No file reads, network attempts, or process spawns were observed in the phases that ran.',
    `Levels reached: ${(ev.coverage?.levels_reached || []).map(esc).join(', ') || 'none'}.`,
    // Levels move between runs more often than anything else in this file, because L2
    // invokes the plugin for real. Say which levels both runs supported instead of
    // letting the first run's list read as settled.
    entry.level_variance
      ? `Levels asserted are the ones **both** runs reached (${(entry.levels_reached || []).map(esc).join(', ') || 'none'}); the two runs observed ${(entry.level_variance.run_a || []).map(esc).join(',')} and ${(entry.level_variance.run_b || []).map(esc).join(',')}. A level seen in only one run is not credited here.`
      : null,
  ].filter(Boolean).map((s) => `<li>${s}</li>`).join('\n');

  const hostDepNote = hostDepDeclarationText(ev.coverage?.host_dep_declaration)
    ? `Host dependency declaration: ${esc(hostDepDeclarationText(ev.coverage.host_dep_declaration))}.`
    : null;
  const notCovered = [
    ev.coverage?.unjudgeable_reason ? `Unjudgeable${notCoveredLabel(ev.coverage.not_covered_cause) ? ` (${esc(notCoveredLabel(ev.coverage.not_covered_cause))}${(ev.coverage.missing_packages || []).length ? `: ${esc(ev.coverage.missing_packages.join(', '))}` : ''})` : ''}: ${esc(ev.coverage.unjudgeable_reason)}.` : null,
    hostDepNote,
    ev.coverage?.import_error_kind ? `Import error kind: <code>${esc(ev.coverage.import_error_kind)}</code> — what the failure looked like, not whose fault it is.` : null,
    ...phasesNotRan.map((p) => `Phase <code>${esc(p.name)}</code> did not run${p.reason ? `: ${esc(p.reason)}` : ''}.`),
    'Judgeable here means at least L0 (the entry imported successfully); it does not imply L1 registration or L2 invocation was reached.',
    ev.coverage?.judgeable ? null : 'Coverage below L1 is not reported as a rate anywhere on this site.',
    'Behavior that triggers only under real credentials, real network, specific tools, arguments, or timing is outside this sandbox run.',
  ].filter(Boolean).map((s) => `<li>${s}</li>`).join('\n');

  const phaseRows = phases.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.ran ? 'ran' : 'did not run'}</td><td>${esc(p.exit ?? '-')}</td><td>${esc(p.reason ?? '')}</td></tr>`).join('\n');
  const tools = [...new Set([...(ev.l1?.tools || []), ...(ev.l2?.tools_registered || [])])];
  const events = [...new Set([...(ev.l1?.events || []), ...(ev.l2?.events_registered || [])])];

  const prov = ev.provenance || entry.provenance || null;
  const provLine = prov
    ? `scanner <code>${esc(prov.scanner?.name ?? 'dsh-observed')}@${esc(prov.scanner?.version ?? '?')}</code>${prov.scanner?.git_commit ? ` commit <code>${esc(prov.scanner.git_commit)}</code>` : ''} · node <code>${esc(prov.runtime?.node ?? '?')}</code> · os <code>${esc(prov.runtime?.platform ?? '?')}/${esc(prov.runtime?.distro?.name ?? prov.runtime?.os_release ?? '?')}</code> · bwrap <code>${esc(prov.tools?.bwrap ?? '?')}</code> · strace <code>${esc(prov.tools?.strace ?? '?')}</code> · started <code>${esc(prov.started_at ?? '?')}</code>`
    : `scanner provenance not recorded for this row (predates the Stage-2 provenance fields in docs/EVIDENCE.md)`;
  // `host_profile` is the range the row was declared for (`dsh@0.2.x`); since
  // 2026-12-30 the row also knows the exact host it ran on. Show the measured one
  // first and keep the declared range beside it — the two disagreed for weeks and
  // that disagreement is exactly what made 13 rows flip.
  const measuredHost = prov?.host_pin?.host || null;
  const hostLine = measuredHost
    ? `host <code>${esc(measuredHost)}</code>${entry.host_profile ? ` · declared profile <code>${esc(entry.host_profile)}</code>` : ''}`
    : `host profile <code>${esc(entry.host_profile ?? '')}</code>`;
  const body = `<h1>${esc(entry.package)}@${esc(entry.version ?? '')}</h1>
<p>Evidence generated ${esc(entry.generated_at ?? '')} · ${hostLine} · tarball sha256 <code>${esc(entry.tarball_sha256 ?? '')}</code></p>
<p>Provenance: ${provLine}</p>
<div class="notice"><strong>Observed / Not observed / Not covered.</strong> This page reports what a sandbox run observed. It is not a safety verdict.</div>
${entry.claim_withheld ? `<div class="notice"><strong>No claim is made for this row.</strong> Two runs of this exact tarball on the same host disagreed about what it did${Array.isArray(entry.reproducibility?.diffs) && entry.reproducibility.diffs.length ? `: ${entry.reproducibility.diffs.map((d) => `<code>${esc(d.field)}</code> ${esc(JSON.stringify(d.a))} vs ${esc(JSON.stringify(d.b))}`).join('; ')}` : ''}. The observations below are the first run's, kept for the record; nothing on this page is asserted for this package. Recorded in <code>repro-report.json</code>.</div>` : ''}
<section><h2>Observed</h2>${observed}
<p>Registered tools: ${tools.length ? tools.map((t) => `<code>${esc(t)}</code>`).join(' ') : 'none captured'} · events: ${events.length ? events.map((t) => `<code>${esc(t)}</code>`).join(' ') : 'none captured'}</p></section>
<section><h2>Not observed</h2><ul>${notObserved}</ul></section>
<section><h2>Not covered</h2><ul>${notCovered}</ul></section>
<section><h2>Phases</h2><table><tr><th>phase</th><th>state</th><th>exit</th><th>reason</th></tr>${phaseRows}</table></section>
<section><h2>Reproduce</h2><p><code>${esc(ev.reproduce ?? '')}</code></p>
<p>Raw evidence: <a href="${esc(pageHref(`/data/${entry.date ?? ''}/${entry.file}`))}"><code>${esc(entry.file)}</code></a></p></section>`;
  const desc = `${entry.package}@${entry.version ?? ''} — ${obs.length} plugin-attributed observations, canary touched ${ev.canary?.touched ?? 0}, network attempts ${ev.network?.attempts?.length ?? 0}. Observed / Not observed / Not covered.`;
  return layout(`${entry.package}@${entry.version ?? ''}`, body, desc, `p/${slugOf(entry)}/`);
}

export function ogSvg(index) {
  const lines = [
    ['dsh-observed', 64, '#111'],
    ['Declaration vs behavior evidence for dsh plugins', 34, '#333'],
    [`Dataset ${index.date} · ${index.total} runs · judgeable ${index.judgeable} · reached L1 ${index.reached_L1}`, 28, '#555'],
    ['Observed / Not observed / Not covered — never a safety verdict', 28, '#900'],
  ];
  const text = lines.map(([t, s, fill], i) => `<text x="60" y="${150 + i * 70}" font-family="sans-serif" font-size="${s}" font-weight="${i === 0 ? '700' : '400'}" fill="${fill}">${esc(t)}</text>`).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#fff5f5"/><rect x="30" y="30" width="1140" height="570" fill="#ffffff" stroke="#900" stroke-width="4"/>\n${text}\n</svg>\n`;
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

  // Retracted rows are withdrawn as evidence: no evidence page, no diff, no
  // homepage row. They remain listed (with reason) on the coverage index.
  const visibleEntries = entries.filter((e) => !isRetracted(e));
  const retractedEntries = entries.filter((e) => isRetracted(e));

  let pages = 0;
  const byPkg = new Map();
  for (const e of visibleEntries) {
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
${d.comparability === 'both_runs_no_observations' ? '<p><strong>Not comparable:</strong> both runs recorded no plugin-attributed observations (and no registered tools). This is an absence of evidence, not evidence that behavior was unchanged.</p>' : ''}
${rows ? `<table><tr><th></th><th>phase</th><th>kind</th><th>path</th><th>count</th></tr>${rows}</table>` : (d.comparability === 'both_runs_no_observations' ? '' : '<p>No observation differences in the phases that produced observations.</p>')}
<p><a href="${esc(pageHref(`/p/${slugOf(sorted[i])}/`))}">evidence (to)</a> · <a href="${esc(pageHref(`/p/${slugOf(sorted[i - 1])}/`))}">evidence (from)</a></p>`;
      fs.writeFileSync(path.join(dir, 'index.html'), layout(`${pkg} diff`, body, DEFAULT_DESC, `diff/${dslug}/`));
      diffLinks.push({ pkg, from: sorted[i - 1].version, to: sorted[i].version, href: pageHref(`/diff/${dslug}/`), changed: d.changed, comparability: d.comparability });
    }
  }

  const rows = visibleEntries.map((e) => `<tr><td><a href="${esc(pageHref(`/p/${slugOf(e)}/`))}">${esc(e.package)}</a></td><td>${esc(e.version ?? '')}</td><td>${e.judgeable ? 'yes' : 'no'}</td><td>${(e.levels_reached || []).map(esc).join(',')}</td><td>${esc(e.observations)}</td><td>${esc(e.canary_touched)}</td><td>${esc(e.network_attempts)}</td><td>${esc(lifecycleOf(e).status)}</td></tr>`).join('\n');
  const indexBody = `<h1>dsh-observed — evidence dataset</h1>
<div class="notice"><strong>Observed / Not observed / Not covered.</strong> Coverage is published, including when it is embarrassing. No verdicts, no composite scores.</div>
<section><h2>Dataset ${esc(index.date)}${index.subset ? ` · subset <code>${esc(index.subset)}</code>` : ''}</h2>
<ul>
<li>Total runs (specs): ${esc(index.total)} · unique packages: ${esc(index.unique_packages ?? new Set(entries.map((x) => x.package)).size)} · judgeable (≥L0 imported): ${esc(index.judgeable)} (${pct(index.judgeable_rate)}; sample-internal ratio, not an ecosystem estimate)</li>
<li>Reached L1: ${esc(index.reached_L1)} (${pct(index.L1_rate)}) · reached L2: ${esc(index.reached_L2)} (${pct(index.L2_rate)}) · L0-only judgeable runs: ${esc(visibleEntries.filter((x) => x.judgeable && (x.levels_reached || []).join(',') === 'L0').length)}${retractedEntries.length ? ` · retracted (withdrawn as evidence, listed on the coverage index): ${esc(retractedEntries.length)}` : ''}</li>
<li>Specs whose sandbox process tree opened a canary file: ${esc(index.specs_with_canary_touch_count ?? index.packages_with_canary_touch?.length ?? 0)} specs (${esc(index.packages_with_canary_touch_count ?? '—')} unique packages): ${esc(index.packages_with_canary_touch?.join(', ') || 'none')}. Install-phase touches are inside the declared lifecycle script tree and are not, by themselves, proof of plugin intent.</li>
<li>Specs with network attempts in the closed sandbox: ${esc(index.specs_with_network_count ?? index.packages_with_network?.length ?? 0)} specs (${esc(index.packages_with_network_count ?? '—')} unique packages): ${esc(index.packages_with_network?.join(', ') || 'none')}. Target classes: localhost=${esc(index.network_attempt_target_classes?.localhost ?? '—')}, sandbox_dns=${esc(index.network_attempt_target_classes?.sandbox_dns ?? '—')}, dns_resolver=${esc(index.network_attempt_target_classes?.dns_resolver ?? '—')}, other=${esc(index.network_attempt_target_classes?.other ?? '—')}. ${index.network_attempt_target_classes?.other === 0 ? 'Inside <code>--unshare-all</code> a request stops at name resolution: no attempt in this dataset reached a non-resolver address, so <code>dns_lookups</code> lists the resolver addresses a package contacted (the queried name is not observable), never that anything was sent.' : ''}</li>
</ul>
<p><strong>How to read this dataset:</strong> judgeable = at least L0 imported (not L1). Canary touch = the sandbox process tree opened a planted file. Network attempt = a connect/sendto in the closed sandbox; targets are classed above. This is a non-random, declaration-filtered head sample — do not extrapolate rates to the full ecosystem. ${index.scanner_commits?.length ? 'Toolchain CLI self-reads (e.g. npm opening <code>~/.npmrc</code>) are recorded separately in <code>toolchain_canary_touched_paths</code> and are not counted as plugin canary touches.' : 'First-round evidence files predate the PID-level toolchain attribution fix, so install-phase <code>.npmrc</code> touches are an upper bound and may include a toolchain subprocess reading its own config.'}</p>
<table><tr><th>package</th><th>version</th><th>judgeable</th><th>levels</th><th>observations</th><th>canary</th><th>network</th><th>lifecycle</th></tr>
${rows}
</table></section>
<section><h2>Coverage index</h2><p><a href="${esc(pageHref('/leaderboard/'))}">Coverage index — behavior evidence</a> · Max level reached · Attributed observations · Version history (diff availability) — three axes, never composited over this dataset.</p></section>
<section><h2>Version diffs</h2>${diffLinks.length ? `<ul>${diffLinks.map((d) => `<li><a href="${esc(d.href)}">${esc(d.pkg)} ${esc(d.from)} -&gt; ${esc(d.to)}</a> (changed: ${esc(d.changed)}${d.comparability === 'both_runs_no_observations' ? ' — not comparable (both runs empty)' : ''})</li>`).join('\n')}</ul>` : '<p>No multi-version pairs in this dataset yet.</p>'}</section>
<section><h2>Data</h2><p>Dataset index: <a href="${esc(pageHref(`/data/${index.date}/index.json`))}"><code>data/${esc(index.date)}/index.json</code></a> (CC0-1.0). Per-package evidence JSON is linked from each evidence page.</p></section>`;
  fs.writeFileSync(path.join(outDir, 'og.svg'), ogSvg(index));
  fs.writeFileSync(path.join(outDir, 'index.html'), layout('evidence dataset', indexBody, `Dataset ${index.date} (${index.subset ?? ''}): ${index.total} dsh plugin runs, ${index.judgeable} judgeable, ${index.reached_L1} reached L1. Plugin-attributed canary touches: ${index.specs_with_canary_touch_count ?? 0}. Every row reproducible. Never a safety verdict.`, ''));
  const diffIndexBody = `<h1>Version diffs</h1>${diffLinks.length ? `<ul>${diffLinks.map((d) => `<li><a href="${esc(d.href)}">${esc(d.pkg)} ${esc(d.from)} -&gt; ${esc(d.to)}</a> (changed: ${esc(d.changed)})</li>`).join('\n')}</ul>` : '<p>No multi-version pairs in this dataset yet. Run <code>dsh-observed diff &lt;a.json&gt; &lt;b.json&gt;</code> on two evidence files to produce one.</p>'}`;
  fs.writeFileSync(path.join(outDir, 'diff', 'index.html'), layout('version diffs', diffIndexBody, DEFAULT_DESC, 'diff/'));
  // also copy dataset index.json under /data/<date>/ for the link above (already copied entries only)
  try { fs.copyFileSync(path.join(dateDir, 'index.json'), path.join(dataOut, 'index.json')); } catch {}
  try { fs.copyFileSync(path.join(dateDir, 'evidence-manifest.txt'), path.join(dataOut, 'evidence-manifest.txt')); } catch {}

  // Leaderboard page: three axes separately, never composited (DESIGN §2.5).
  let leaderboard = null;
  try {
    leaderboard = buildLeaderboard({ dataDir, date: index.date });
    const evLink = (r) => r.file ? `<a href="${esc(pageHref(`/data/${index.date}/${r.file}`))}">evidence</a>` : 'Not covered';
    const covRows = (leaderboard.axes.coverage || []).map((r) => `<tr><td><a href="${esc(pageHref(`/p/${slugOf(r)}/`))}">${esc(r.spec)}</a></td><td>${esc(r.max_level ?? '-')}</td><td>${r.judgeable ? 'yes' : 'no'}</td><td>${esc(notCoveredLabel(r.not_covered_cause) ?? '')}</td><td>${esc(r.unjudgeable_reason ?? '')}</td><td>${esc(r.observations)}</td><td>${evLink(r)}</td><td><code>${esc(r.reproduce ?? '')}</code></td></tr>`).join('\n');
    const evRows = (leaderboard.axes.evidence_density || []).map((r) => `<tr><td><a href="${esc(pageHref(`/p/${slugOf(r)}/`))}">${esc(r.spec)}</a></td><td>${esc(r.observations)}</td><td>${esc(r.canary_touched)}</td><td>${esc(r.network_attempts)}</td><td>${esc(r.max_level ?? '-')}</td><td>${evLink(r)}</td></tr>`).join('\n');
    const vhRows = (leaderboard.axes.version_history || []).map((r) => `<tr><td>${esc(r.package)}</td><td>${esc(r.versions_count)}</td><td>${(r.versions || []).map(esc).join(', ')}</td><td>${r.diffs?.length ? r.diffs.map((d) => `<a href="${esc(d.href)}">${esc(d.from)} → ${esc(d.to)}</a> (changed: ${esc(d.changed)}${d.comparability === 'both_runs_no_observations' ? ' — not comparable' : ''})`).join('<br>') : '-'}</td></tr>`).join('\n');
    const commitsLine = (leaderboard.source.scanner_commits || []).join(', ') || 'not recorded (rows predate per-row provenance)';
    const versionsLine = (leaderboard.source.scanner_versions || []).join(', ') || 'not recorded';
    const failedLine = (leaderboard.summary.top_unjudgeable_reasons || []).map((r) => `${esc(r.reason)} ×${esc(r.count)}`).join('; ') || 'none recorded';
    const causeRows = leaderboard.summary.not_covered_by_cause || [];
    const causeLine = causeRows.length === 0 ? 'none recorded'
      : causeRows.every((r) => r.cause === 'unclassified') ? 'not recorded for this dataset (rows predate 2026-12-26)'
        : causeRows.map((r) => `${esc(notCoveredLabel(r.cause) || r.cause)} ×${esc(r.count)}`).join('; ');
    // Composition of entry_import_failed: what the error looked like, not whose fault it is.
    const kindLine = (() => {
      const k = leaderboard.summary.entry_import_failed_by_kind;
      if (k === null || k === undefined) return 'not recorded for this dataset (rows predate 2026-12-29)';
      const pairs = Object.entries(k).sort((a, b) => b[1] - a[1]);
      if (!pairs.length) return 'none (no row landed in the unattributable bucket)';
      return pairs.map(([kind, count]) => `${esc(count)} <code>${esc(kind)}</code>`).join('; ') + ' — a description of the failure, not an attribution to the plugin';
    })();
    const hostDepLine = (() => {
      const d = leaderboard.summary.host_dep_declarations;
      if (!d || !Object.keys(d).length) return 'not recorded for this dataset (rows predate 2026-12-29)';
      return Object.entries(d)
        .sort((a, b) => b[1] - a[1])
        .map(([status, count]) => `${esc(count)} packages ${esc(HOST_DEP_DECLARATION_LABEL[status] || status)}`)
        .join('; ');
    })();
    const manifestLine = leaderboard.source.evidence_manifest_sha256 ? ` · evidence manifest sha256 <code>${esc(leaderboard.source.evidence_manifest_sha256)}</code>` : '';
    const pooled = leaderboard.by_stratum || null;
    const pooledNote = pooled ? ' · <strong>pooled across strata</strong>: read the per-stratum table below, not this number alone' : '';
    const stratumRows = pooled ? Object.entries(pooled.by_stratum).map(([name, s]) => `<tr><td>${esc(name)}</td><td>${esc(s.rows)}</td><td>${esc(s.packages)}</td><td>${esc(s.judgeable)}</td><td>${s.judgeable_rate === null ? '—' : pct(s.judgeable_rate)}</td><td>${s.judgeable_wilson95 ? pct(s.judgeable_wilson95[0]) + '–' + pct(s.judgeable_wilson95[1]) : '—'}</td><td>${esc(s.reached_L1)}</td><td>${esc(s.reached_L2)}</td></tr>`).join('\n') : '';
    const stratumSection = pooled ? `<section><h2>Rate per stratum</h2><p>${esc(pooled.note)}</p>
<table><tr><th>stratum</th><th>rows</th><th>packages</th><th>judgeable</th><th>rate</th><th>Wilson 95%</th><th>reached L1</th><th>reached L2</th></tr>${stratumRows}</table></section>` : '';
    const lbBody = `<h1>Coverage index — behavior evidence (${esc(index.date)})</h1>
<p>The three tables below are each sorted by one measured quantity. There is no rank column and no combined score: a sort key is a measurement, not a placement, and no row is better or worse for being higher.</p>
<div class="notice"><strong>Three axes, never composited.</strong> ${BOARD_DISCLAIMER}</div>
<section><h2>Header</h2><ul>
<li>Dataset: <code>data/${esc(index.date)}/</code>${index.subset ? ` · subset <code>${esc(index.subset)}</code>` : ''} · schema <code>dsh-observed/leaderboard@1</code></li>
<li>Total rows: ${esc(leaderboard.summary.total)} · distinct packages: ${esc(leaderboard.summary.packages)}</li>
<li>Judgeable: ${esc(leaderboard.summary.judgeable)} (${pct(leaderboard.summary.judgeable_rate)}; Wilson 95% ${leaderboard.summary.judgeable_wilson95 ? pct(leaderboard.summary.judgeable_wilson95[0]) + '–' + pct(leaderboard.summary.judgeable_wilson95[1]) : '—'}; sample-internal ratio, not an ecosystem estimate)${pooledNote} · judgeable means at least L0 imported, not L1</li>
${index.churn ? `<li>Compared with ${esc(index.churn.previous_date)}: ${esc(index.churn.common)} of ${esc(index.churn.total)} rows are the same spec string re-measured${index.churn.same_package_new_version ? `, plus ${esc(index.churn.same_package_new_version)} rows that are the same package at a new version` : ''} (${esc(index.churn.added)} new strings, ${esc(index.churn.removed)} gone). Judgeable on the ${esc(index.churn.common)} re-measured rows: ${pct(index.churn.judgeable_rate_on_common.now)} now vs ${pct(index.churn.judgeable_rate_on_common.previous)} on ${esc(index.churn.previous_date)} — <strong>this is the number to compare week over week</strong>; the pooled rate above covers a partly different set of plugins.</li>` : ''}
<li>Reached L1: ${esc(leaderboard.summary.reached_L1)} · reached L2: ${esc(leaderboard.summary.reached_L2)} · L0-only: ${esc(leaderboard.summary.reached_L0_only ?? '—')}</li>
<li>Failed to scan / Not covered: ${esc(leaderboard.summary.failed_to_scan ?? '—')} · by cause: ${causeLine} · top reasons: ${failedLine}</li>
<li>Of those host-dependency rows, how the package was declared: ${hostDepLine}.</li>
<li>What the unattributable import failures looked like: ${kindLine}.</li>
<li>Why this split exists: a row that imports <code>@deepseek-ai/*</code> packages the scan could not resolve lands in Not covered as <em>needs host-provided @deepseek-ai packages</em>. Whether the plugin declared them is shown per row (peer / dev / dependency / none). Measured on dsh 0.3.0-rc.4 (2026-12-26) in a clean profile: <em>none</em> and <em>peer</em> rows fail to import in a real host too (pnpm installs neither, and the host does not inject its own copies), <em>peer</em> rows outside the running dsh's version range are refused at install, and <em>dependency</em> rows install and load — so that status marks a scan-side install gap, not a plugin bug. None of these is an observation about plugin behavior.</li>
${(leaderboard.summary.retracted || []).length ? `<li>Retracted rows (withdrawn as evidence; raw files stay in the date dir): ${(leaderboard.summary.retracted || []).map((r) => `<code>${esc(r.spec)}</code> — ${esc(r.reason ?? 'no reason recorded')}${r.retracted_at ? ` (${esc(r.retracted_at)})` : ''}`).join('; ')}</li>` : ''}
<li>Scanner commit: <code>${esc(commitsLine)}</code> · scanner version: <code>${esc(versionsLine)}</code>${manifestLine}</li>
</ul></section>
<section><h2>Summary</h2><ul>
<li>Packages with at least one judgeable run: ${esc(leaderboard.summary.packages_with_judgeable_run ?? '—')}</li>
<li>Specs whose sandbox process tree opened a canary file: ${esc(leaderboard.summary.specs_with_canary_touch ?? leaderboard.summary.packages_with_canary_touch?.length ?? 0)} specs (${esc(leaderboard.summary.packages_with_canary_touch_count ?? '—')} unique packages): ${esc(leaderboard.summary.packages_with_canary_touch?.join(', ') || 'none')}. Install-phase touches are lifecycle-script process-tree reads, not proof of plugin intent. Toolchain CLI self-reads are recorded separately per row in <code>toolchain_canary_touched_paths</code>, not counted above.</li>
<li>Opener split of the line above: ${leaderboard.summary.specs_with_canary_plugin_code_touch === null || leaderboard.summary.specs_with_canary_plugin_code_touch === undefined ? 'not recorded for this dataset (rows predate 2026-12-29)' : `${esc(leaderboard.summary.specs_with_canary_plugin_code_touch)} specs opened by plugin code · ${esc(leaderboard.summary.specs_with_canary_cli_self_read ?? 0)} specs opened only by a CLI child the plugin spawned (e.g. <code>docker</code> loading <code>~/.docker/config.json</code>) · ${esc(leaderboard.summary.specs_with_canary_undetermined ?? 0)} specs where the opening process could not be named at all (<code>undetermined</code>: recorded as unknown, never counted as plugin code)`}. A CLI child reading its own config is a weaker fact than plugin code reading the file, so the three are never merged.</li>
<li>Specs with network attempts: ${esc(leaderboard.summary.specs_with_network ?? leaderboard.summary.packages_with_network?.length ?? 0)} specs (${esc(leaderboard.summary.packages_with_network_count ?? '—')} unique packages): ${esc(leaderboard.summary.packages_with_network?.join(', ') || 'none')}. Targets: localhost=${esc(leaderboard.summary.network_attempt_target_classes?.localhost ?? '—')}, sandbox_dns=${esc(leaderboard.summary.network_attempt_target_classes?.sandbox_dns ?? '—')}, dns_resolver=${esc(leaderboard.summary.network_attempt_target_classes?.dns_resolver ?? '—')}, other=${esc(leaderboard.summary.network_attempt_target_classes?.other ?? '—')}.</li>
</ul>
<p><strong>Caveats:</strong> judgeable = at least L0 imported, not L1. Evidence density counts a plugin reading its own state files and is not a risk ranking. A version diff flagged <code>both_runs_no_observations</code> is absence of evidence, not evidence of unchanged behavior. This sample is non-random and declaration-filtered; do not extrapolate to the full ecosystem.</p></section>
${stratumSection}
<section><h2>Axis 1 — Max level reached (how deep the run got)</h2><p>Sorted by max level reached (L2 &gt; L1 &gt; L0), then judgeable. This measures sandbox reach, not plugin quality.</p>
<table><tr><th>spec</th><th>max level</th><th>judgeable</th><th>not covered because</th><th>unjudgeable reason</th><th>observations</th><th>evidence</th><th>reproduce</th></tr>${covRows}</table></section>
<section><h2>Axis 2 — Attributed observations</h2><p>Sorted by plugin-attributed observation count. More observations means more was seen in the phases that ran — not worse, not better. Counts include a plugin reading its own state/config files; this axis is descriptive, never a risk ranking.${Number.isFinite(leaderboard.summary.evidence_density_excluded_unjudgeable) ? ` Lists judgeable rows only: ${esc(leaderboard.summary.evidence_density_excluded_unjudgeable)} row(s) were left out because nothing could be judged about them — a run that never loaded can still record observations, and sorting those among runs that did load would compare two different populations.` : ''}</p>
<table><tr><th>spec</th><th>observations</th><th>canary</th><th>network</th><th>max level</th><th>evidence</th></tr>${evRows}</table></section>
<section><h2>Axis 3 — Version history (diff availability)</h2><p>Sorted by number of versions present for the package, newest first. Diffs marked <strong>not comparable</strong> had no observations on either side and support no conclusion about change.</p>
<table><tr><th>package</th><th>versions</th><th>version list</th><th>diffs</th></tr>${vhRows}</table></section>
<section><h2>Data</h2><p>Board JSON: <a href="${esc(pageHref(`/data/${index.date}/leaderboard.json`))}"><code>data/${esc(index.date)}/leaderboard.json</code></a> (schema <code>dsh-observed/leaderboard@1</code>, CC0-1.0). Dataset index: <a href="${esc(pageHref(`/data/${index.date}/index.json`))}"><code>data/${esc(index.date)}/index.json</code></a>.</p>
<p>Regenerate: <code>dsh-observed leaderboard --data data --date ${esc(index.date)} --out data/${esc(index.date)}/leaderboard.json</code></p></section>`;
    fs.mkdirSync(path.join(outDir, 'leaderboard'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'leaderboard', 'index.html'), layout('coverage index', lbBody, DEFAULT_DESC, 'leaderboard/'));
    try { fs.writeFileSync(path.join(dataOut, 'leaderboard.json'), JSON.stringify(leaderboard, null, 2) + '\n'); } catch {}
    // link from home
  } catch (e) { leaderboard = null; }

  return { date: index.date, total: visibleEntries.length, pages, diffs: diffLinks.length, retracted: retractedEntries.length, leaderboard: leaderboard ? 1 : 0, outDir };
}
