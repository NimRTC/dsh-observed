#!/usr/bin/env node
// Retrofits an existing `specs-*.json` selection record into a `selection@1` file so an
// already-scanned dataset becomes self-describing and the coverage index can print
// per-stratum rates (lib/leaderboard.mjs by_stratum reads data/<date>/selection.json).
//
// This only re-states a rule that is already written down in `specs-*.json` — it does not
// re-select anything, and it never executes catalog metadata.
//
//   node scripts/selection-record.mjs scripts/specs-redline-120.json \
//     --stratum redline \
//     --rule "top 120 by npm weekly downloads among catalog packages declaring reads credentials/secrets AND has network access" \
//     --pairs scripts/specs-redline-pairs.txt \
//     --source "scripts/specs-redline-120.json, scripts/specs-redline-pairs.txt, scripts/select-redline.mjs, scripts/select-pairs.mjs" \
//     --out data/2026-12-26/selection.json
//
// Previous-version rows are listed under `secondary.previous_versions`, NOT as a second stratum:
// they belong to packages already selected, and a stratum is a package-level selection rule.
import fs from 'node:fs';
import path from 'node:path';

export const SELECTION_SCHEMA = 'dsh-observed/selection@1';

const specOf = (c) => (typeof c === 'string' ? c : c?.spec);

/** Pure: specs json + optional pairs list -> selection@1 record. */
export function buildSelectionRecord(opt = {}) {
  const { meta, stratum = 'redline', rule, previousVersions = [], generatedAt, source } = opt;
  if (!meta || !Array.isArray(meta.specs)) throw new Error('buildSelectionRecord: meta.specs required');
  if (!rule) throw new Error('buildSelectionRecord: rule text required (a stratum is a written rule, not a label)');
  const specs = meta.specs.map(specOf).filter(Boolean);
  if (!specs.length) throw new Error('buildSelectionRecord: meta.specs is empty');
  const pairs = previousVersions.map(specOf).filter(Boolean);
  return {
    schema: SELECTION_SCHEMA,
    generated_at: generatedAt ?? new Date().toISOString(),
    retrofitted: true,
    source: source ?? null,
    catalog: {
      name: meta.catalog_name ?? null,
      updated: meta.catalog_updated ?? null,
      count: meta.total_candidates ?? null,
      total_plugins: meta.total_candidates ?? null,
      npm_candidates: meta.npm_candidates ?? null,
    },
    rule: {
      order: 'npm weekly downloads desc, then package name asc',
      strata: { [stratum]: rule },
      disjoint: true,
      pinnable_version_required: true,
      previous_versions: pairs.length
        ? 'previous version of the top head packages, scanned to produce a comparable diff; these rows belong to already-selected packages and therefore inherit that package stratum'
        : null,
    },
    quotas: { total: specs.length + pairs.length, [stratum]: specs.length, previous_versions: pairs.length },
    counts: {
      catalog_plugins: meta.total_candidates ?? null,
      candidates: meta.npm_candidates ?? null,
      selected: specs.length + pairs.length,
      [stratum]: specs.length,
      previous_versions: pairs.length,
    },
    strata: { [stratum]: specs.map((spec) => ({ spec })) },
    secondary: { previous_versions: pairs },
    specs: [...specs, ...pairs],
  };
}

function parseArgs(argv) {
  const out = { pairs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stratum') out.stratum = argv[++i];
    else if (a === '--rule') out.rule = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--source') out.source = argv[++i];
    else if (a === '--pairs') out.pairs.push(argv[++i]);
    else if (a === '--meta') out.meta = argv[++i];
    else if (!a.startsWith('--')) { if (out.meta) out.pairs.push(a); else out.meta = a; }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.meta || !args.out || !args.rule) {
    console.error('usage: node scripts/selection-record.mjs <specs.json> --stratum <name> --rule "<text>" [--pairs <list.txt>] [--source "..."] --out <selection.json>');
    process.exit(3);
  }
  const meta = JSON.parse(fs.readFileSync(args.meta, 'utf8'));
  const previousVersions = args.pairs.flatMap((f) => fs.readFileSync(f, 'utf8')
    .split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
  const rec = buildSelectionRecord({ meta, stratum: args.stratum, rule: args.rule, previousVersions, source: args.source });
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(rec, null, 2) + '\n');
  console.log(`selection ${SELECTION_SCHEMA}: ${rec.counts.selected} specs (${rec.counts[args.stratum]} ${args.stratum} + ${rec.counts.previous_versions} previous versions) -> ${args.out}`);
}
