# Selection

How the packages in a dataset get chosen, why the current 200 looks the way it does, and how to
regenerate it exactly. Selection is the part of a dataset that is easiest to fake and hardest to
notice, so the rule here is mechanical and the audit record is published with the list.

Machinery: `lib/select.mjs` (pure functions), `scripts/select-top.mjs` (CLI),
`test/select.test.mjs` (the rule, asserted). Refreshing a dataset: `scripts/weekly.sh`.

## The problem with the previous subset

`redline-head-120` was selected only from packages whose catalog metadata declares
**credential access AND network access**, then ordered by downloads. That is a defensible
risk-stratified sample, but it is **not** "popular plugins", and a rate computed on it cannot be
described as one. Reporting "117/132 judgeable" from that sample as if it characterised the
ecosystem would be an overreach — the sample was chosen precisely because it is unusual.

## The rule now: two disjoint strata, 200 rows

| Stratum | Size | Definition |
|---|---|---|
| `redline` | 60 | **declares** credential access AND network access, top 60 by downloads |
| `popular` | 140 | every other pinnable package, top 140 by downloads |

- Ordering: npm weekly downloads **desc**, ties broken by package name **asc**. Stars are not used:
  they measure attention, not installs, and they are trivially inflated.
- Allocation order: `redline` first, then `popular` fills the rest while skipping anything already
  taken. Strata are **disjoint** — a package appears once, in the stratum it qualified for first.
- Both strata are reported separately. A pooled number is allowed only with the weights stated
  (`60/200` redline, `140/200` popular), and never called an ecosystem rate.
- "Declares" means catalog metadata (`capabilityRedLines` / `capabilities`), nothing else.
  A stratum is a **selection rule, not a risk level**, and the spec file says so in its header.

Quotas are configuration, not truth: `--total` and `--redline` change them, and every dataset
records the values it used in `selection@1` so a reader can recompute the sample.

## Why 200 first, then 1000 weekly

- The first published dataset was 200 (redline 60 + popular 140): roughly one nightly run at
  concurrency 3, Wilson interval about ±5pp — enough to prove the pipeline end to end.
- The weekly cadence now runs 1000 (redline 300 + popular 700, the same 30/70 mix) overnight
  Sunday (Beijing) at concurrency 4: ~2.5–3h on the 4-vCPU runner, PR open before Monday-morning
  review. The redline pool supports it: 776 pinnable packages declare credentials AND network
  in the 2026-12-23 catalog snapshot, and the 300th-ranked redline package still has ~2,000
  weekly downloads — the quota deepens the stratum, it does not pad it with the long tail. If a
  future snapshot cannot fill the quota, `short_of_quota` is recorded, never silently padded.
- At n=1000 the pooled `judgeable` rate carries a Wilson interval of about ±2pp; per-stratum
  intervals (n=300 / n=700) are roughly ±3–4pp. Publishing the interval is honest; publishing a
  flat percentage is not — at any n.
- Breadth past 1,000 was not taken: rows nobody opens cost the same scan time as rows everybody
  opens. **Freshness and per-version diffs are worth more than volume** beyond this point, so
  the budget after 1,000 goes to re-running the same selection weekly.

## Version policy

- A version is pinned at selection time; ranges, tags and `^~>=` are rejected and counted
  (`excluded.not_exact_version`), never silently resolved.
- Re-scans keep the already-published version and add the new one, which is what makes the
  `version_history` axis and `/diff/` pages grow.
- For the head packages, previous versions are added via `scripts/select-pairs.mjs` and merged into
  the same date directory, so a version delta exists as two rows rather than one claim.

## Exclusions, all recorded

A package missing from the list must be explainable. `selection@1` carries counts for each reason:

| Field | Meaning |
|---|---|
| `excluded.no_name` | no npm name in catalog metadata |
| `excluded.no_version` | no version |
| `excluded.not_exact_version` | version is a range/tag, cannot be pinned |
| `excluded.duplicate_name` | same package listed twice; the higher-download entry wins |
| `excluded.excluded_by_list` | passed via `--exclude` (delisted, renamed, legal hold) |
| `counts.short_of_quota` | fewer pinnable candidates than the quota — reported, never padded |

## Regenerate

```bash
# 1. selection (metadata only; nothing is executed, no network needed)
node scripts/select-top.mjs /tmp/catalog/package/plugins.json \
  --total 200 --redline 60 \
  --out scripts/specs-top200-$(date -u +%F).txt \
  --meta scripts/select-top200-$(date -u +%F).json

# 2. scan (Linux, bwrap + strace; control gate runs first inside weekly.sh)
node scripts/batch.mjs --list scripts/specs-top200-<snapshot>.txt \
  --out /tmp/batch-top200-<snapshot> --concurrency 3

# 3. dataset + site + derived views
node bin/dsh-observed.mjs dataset build --batch /tmp/batch-top200-<snapshot> --out data --date <YYYY-MM-DD> --subset top200-two-stratum
node bin/dsh-observed.mjs site build --data data --out site
node bin/dsh-observed.mjs export allowlist --data data --date <YYYY-MM-DD> --min-level L1 --out allowlist.json
node bin/dsh-observed.mjs leaderboard --data data --date <YYYY-MM-DD> --out data/<YYYY-MM-DD>/leaderboard.json

# 4. the selection record travels with the dataset (weekly.sh does this for you)
cp scripts/select-top200-<snapshot>.json data/<YYYY-MM-DD>/selection.json
```

`data/<date>/selection.json` is the sample definition for that date: catalog snapshot, rule,
quotas, exclusion counts and both strata. A dataset without it is not self-describing, and a
reader cannot tell whether "200" meant popularity or the risk-declared subset.

It is also what makes per-stratum reporting possible: `leaderboard@1 → by_stratum`
(`lib/leaderboard.mjs`) reads this file and prints one `judgeable` rate plus Wilson interval per
stratum, marking the pooled number as a weighted artifact of the mix. Copy it **before** running
`leaderboard`, otherwise the board has no choice but to publish one pooled rate and say so.

For a dataset scanned before this file existed, `scripts/selection-record.mjs` re-states the rule
from the `specs-*.json` that produced the batch into `selection@1` — it does not re-select
anything. Previous-version rows go to `secondary.previous_versions`, never to a second stratum:
they belong to packages that are already selected, and a stratum is a package-level rule, so
splitting them would double-count the same package.

```bash
node scripts/selection-record.mjs scripts/specs-redline-120.json --stratum redline \
  --rule "top 120 by npm weekly downloads among catalog packages declaring reads credentials/secrets AND has network access" \
  --pairs scripts/specs-redline-pairs.txt \
  --out data/<YYYY-MM-DD>/selection.json
```

Filenames carry the **catalog snapshot date**, not the wall-clock date: the same catalog must
produce the same filenames, otherwise a re-run silently looks like a new selection.

## Cadence

| When | What |
|---|---|
| weekly | `scripts/weekly.sh` — gate, select, scan, rebuild dataset/site/allowlist/leaderboard into a new date dir |
| weekly | read `git diff --stat data/` and the new `index.json`; behaviour that moved becomes a `docs/ERRATA.md` line if it contradicts a published claim |
| monthly | review the rule itself: are the quotas still defensible, has the catalog changed shape, do skipped reasons cluster? Record any change as a new selection version, not an edit to an old spec file |
| never | edit an existing `specs-*.txt` in place. A new snapshot means a new file |

## Limits, stated

- Downloads come from catalog metadata as of the snapshot; they are not re-derived per row.
- The catalog itself is a third-party aggregation. If it is wrong about a package's declared
  capabilities, the stratum assignment is wrong too — the scan evidence is unaffected, the
  selection metadata is.
- 200 rows of one ecosystem snapshot is a sample, not a census. Every rate ships with its subset
  name and Wilson interval for exactly this reason.
