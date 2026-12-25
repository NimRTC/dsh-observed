// Pure selection logic for the published package subset. No I/O, no network.
//
// Why this exists: the earlier subsets (`redline-head-120`) were selected only from
// packages that *declare* credential access AND network access. That is a defensible
// risk-stratified sample, but it is not "popular plugins", and a rate computed on it
// cannot be described as one. This module makes the selection rule explicit, two-stratum,
// deterministic and auditable, so `specs-*.txt` is reproducible from a catalog snapshot.
//
// Vocabulary stays descriptive: a stratum is a selection rule, never a risk level.

export const SELECTION_SCHEMA = 'dsh-observed/selection@1';

const CRED_SUBSTRINGS = ['credential', 'secret', 'token', 'password', '.ssh', '.aws', 'api-key', 'apikey'];
const NET_SUBSTRINGS = ['network', 'egress', 'http', 'exfil'];

function asString(v) {
  return typeof v === 'string' ? v : '';
}

function lowerList(list) {
  return Array.isArray(list) ? list.map((x) => asString(x).toLowerCase()) : [];
}

function hitAny(list, substrings) {
  return list.some((entry) => substrings.some((s) => entry.includes(s)));
}

/** Declared capability flags, derived from catalog metadata only. */
export function declaredFlags(plugin) {
  const redlines = lowerList(plugin?.capabilityRedLines);
  const caps = lowerList(plugin?.capabilities);
  const credentials = hitAny(redlines, CRED_SUBSTRINGS) || caps.includes('credential-read');
  const network = hitAny(redlines, NET_SUBSTRINGS) || caps.includes('network');
  return { credentials, network };
}

/**
 * npm weekly downloads, or 0. Kept numeric so sorting never mixes strings and numbers.
 * `downloadsNpm` wins when it parses; otherwise fall back to `downloads`; otherwise 0.
 */
export function downloadsOf(plugin) {
  for (const raw of [plugin?.downloadsNpm, plugin?.downloads]) {
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 0;
}

export function nameOf(plugin) {
  const n = plugin?.npm ?? plugin?.name ?? null;
  return typeof n === 'string' && n.trim() ? n.trim() : null;
}

/** A version we can pin. Ranges, tags, spaces and empty values are not pinnable. */
export function isExactVersion(version) {
  if (typeof version !== 'string') return false;
  const v = version.trim();
  if (!v || /\s/.test(v)) return false;
  if (/^[~^<>*=]|^latest$|^\*$|\|\||\bx\b/i.test(v)) return false;
  return /^[0-9]+\.[0-9]+\.[0-9]+/.test(v) || /^v?[0-9]+\.[0-9]+/.test(v);
}

/**
 * Normalize a catalog into pinnable candidates, recording why each rejection happened.
 * Duplicate package names collapse to the entry with the most downloads (then the
 * highest version string) so one package contributes one row.
 */
export function normalizeCatalog(plugins, { exclude = [] } = {}) {
  const excludedNames = new Set([...exclude].map((s) => String(s).trim()).filter(Boolean));
  const reasons = { no_name: 0, no_version: 0, not_exact_version: 0, excluded_by_list: 0, duplicate_name: 0 };
  const byName = new Map();

  for (const plugin of Array.isArray(plugins) ? plugins : []) {
    const name = nameOf(plugin);
    if (!name) { reasons.no_name += 1; continue; }
    if (excludedNames.has(name)) { reasons.excluded_by_list += 1; continue; }
    const version = asString(plugin.version).trim();
    if (!version) { reasons.no_version += 1; continue; }
    if (!isExactVersion(version)) { reasons.not_exact_version += 1; continue; }

    const candidate = {
      spec: `${name}@${version}`,
      package: name,
      version,
      downloads: downloadsOf(plugin),
      stars: Number(plugin?.stars) || 0,
      category: plugin?.category ?? null,
      capabilities: Array.isArray(plugin?.capabilities) ? plugin.capabilities : [],
      redlines: Array.isArray(plugin?.capabilityRedLines) ? plugin.capabilityRedLines : [],
      page: plugin?.page ?? null,
      tarball: plugin?.tarball ?? null,
      flags: declaredFlags(plugin),
    };

    const prev = byName.get(name);
    if (prev) {
      reasons.duplicate_name += 1;
      const better = candidate.downloads > prev.downloads
        || (candidate.downloads === prev.downloads && candidate.version.localeCompare(prev.version, 'en', { numeric: true }) > 0);
      if (better) byName.set(name, candidate);
      continue;
    }
    byName.set(name, candidate);
  }

  return { candidates: [...byName.values()], reasons };
}

/** downloads desc, then package name asc — the tie-break is part of the rule, not noise. */
export function byDownloadsThenName(a, b) {
  if (b.downloads !== a.downloads) return b.downloads - a.downloads;
  return a.package.localeCompare(b.package, 'en');
}

/**
 * Two strata, disjoint:
 *   redline  — declares credentials AND network, by downloads  (default 60)
 *   popular  — everything else still pinnable, by downloads    (default 140)
 * Redline is allocated first so the risk-stratified slice is never diluted by the
 * popularity slice; a package that qualifies for both appears once, in `redline`.
 */
export function selectStrata(candidates, { total = 200, redlineQuota = 60 } = {}) {
  const ranked = [...candidates].sort(byDownloadsThenName);
  const wantsRedline = ranked.filter((c) => c.flags.credentials && c.flags.network);
  const redline = wantsRedline.slice(0, Math.max(0, Math.min(redlineQuota, total)));
  const taken = new Set(redline.map((c) => c.package));
  const popular = ranked
    .filter((c) => !taken.has(c.package))
    .slice(0, Math.max(0, total - redline.length));
  return { redline, popular };
}

/**
 * Full selection record. Everything needed to re-derive the list and to explain
 * any package that is missing from it.
 */
export function buildSelection(plugins, {
  total = 200,
  redlineQuota = 60,
  exclude = [],
  catalog = {},
  generatedAt = new Date().toISOString(),
} = {}) {
  const { candidates, reasons } = normalizeCatalog(plugins, { exclude });
  const { redline, popular } = selectStrata(candidates, { total, redlineQuota });
  const strata = { popular, redline };
  const specs = [...popular, ...redline].map((c) => c.spec);
  const duplicateSpecs = specs.filter((s, i) => specs.indexOf(s) !== i);

  return {
    schema: SELECTION_SCHEMA,
    generated_at: generatedAt,
    catalog: {
      name: catalog.name ?? null,
      updated: catalog.updated ?? null,
      count: catalog.count ?? (Array.isArray(plugins) ? plugins.length : null),
      total_plugins: Array.isArray(plugins) ? plugins.length : 0,
    },
    rule: {
      order: 'npm weekly downloads desc, then package name asc',
      strata: {
        popular: `top ${total - Math.min(redlineQuota, total)} by downloads after redline allocation`,
        redline: `top ${Math.min(redlineQuota, total)} by downloads among packages declaring credential access AND network access`,
      },
      disjoint: true,
      pinnable_version_required: true,
      exclude_list: [...exclude],
    },
    quotas: { total, redline: Math.min(redlineQuota, total), popular: total - Math.min(redlineQuota, total) },
    counts: {
      catalog_plugins: Array.isArray(plugins) ? plugins.length : 0,
      candidates: candidates.length,
      selected: specs.length,
      popular: popular.length,
      redline: redline.length,
      declared_credentials: candidates.filter((c) => c.flags.credentials).length,
      declared_network: candidates.filter((c) => c.flags.network).length,
      excluded: reasons,
      duplicate_specs: duplicateSpecs,
      short_of_quota: specs.length < total,
    },
    strata,
    specs,
  };
}

/** spec list with `#` comment headers — batch.mjs already ignores comment lines. */
export function renderSpecFile(selection) {
  const lines = [];
  lines.push(`# dsh-observed selection ${selection.schema}`);
  lines.push(`# catalog: ${selection.catalog.name ?? 'unknown'} updated=${selection.catalog.updated ?? 'unknown'} plugins=${selection.counts.catalog_plugins}`);
  lines.push(`# rule: ${selection.rule.order}; strata disjoint; catalog metadata only, nothing executed here`);
  lines.push('# A stratum is a selection rule, not a risk level. Not a safety verdict.');
  lines.push(`# stratum popular n=${selection.counts.popular} (top by downloads after redline allocation)`);
  for (const c of selection.strata.popular) lines.push(c.spec);
  lines.push(`# stratum redline n=${selection.counts.redline} (declares credential access AND network access)`);
  for (const c of selection.strata.redline) lines.push(c.spec);
  if (selection.counts.short_of_quota) {
    lines.push(`# NOTE: only ${selection.counts.selected} pinnable candidates for a quota of ${selection.quotas.total}`);
  }
  return `${lines.join('\n')}\n`;
}

export function parseSpecFile(text) {
  return String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}
