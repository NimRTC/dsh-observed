# Dataset

What is published, in which shape, under which version, and what each field means.

## Layout

```
data/<YYYY-MM-DD>/
  index.json                 # dataset@1 — counts, rates, Wilson intervals, entries[]
  <pkg>@<ver>.json           # evidence@1 — one raw run per package version
  leaderboard.json           # leaderboard@1 — same rows, grouped by axis (no composite)
  selection.json             # selection@1 — optional: which rule picked these packages
allowlist.json               # allowlist@1 — mechanical filter over observed facts
site/                        # generated from data/ — /p/<pkg>@<ver>/ and /diff/
```

`selection.json` is optional but load-bearing: when present, `leaderboard.json` carries
`by_stratum` (one `judgeable` rate + Wilson interval per stratum) and the coverage index prints a
`Rate per stratum` table. When absent, `by_stratum` is `null` and the page says the pooled rate is
a single-sample number — it never guesses a stratum. `secondary.previous_versions` lists
extra scanned versions of already-selected packages; those rows inherit the package's stratum.

Scoped packages are flattened in filenames: `@lemoncat7/dsh-ssh@1.25.0`
→ `_lemoncat7_dsh-ssh_1.25.0.json`. The JSON keeps the real name in `package`.

## Versioning

Published artifacts carry three independent versions. They are not the same number, and
quoting one must not imply the others:

| Artifact | Example | Meaning |
|---|---|---|
| Code | `dsh-observed@0.1.0` + commit | scanner behaviour |
| Dataset | `data/2026-12-25/` + `subset` (`redline-head-120-pairs`) | which packages, which day, which selection rule |
| Schema | `evidence@1`, `dataset@1`, `allowlist@1`, `leaderboard@1` | field contract |

A row is fully identified by `(package, version, dataset date, scanner commit)`.
Quoting a number without those four is not a citation.

## Schemas

- `evidence@1` — one run. Field reference: `docs/EVIDENCE.md`.
- `dataset@1` — `index.json`: `total`, `judgeable`, `judgeable_rate`, Wilson 95% intervals,
  `reached_L1/L2`, `skipped[]`, `entries[]` with per-row `tarball_sha256`, `levels_reached`,
  `observations`, `canary_touched`, `network_attempts`, `generated_at`.
- `allowlist@1` — `generated_at`, `source` (date, subset, total), the exact filter criteria,
  `included_count`, `excluded_count`, and per-exclusion reasons.
- `leaderboard@1` — same rows sorted along three axes: `coverage`, `evidence_density`,
  `version_history`. Never summed into one score.

## Field semantics

| Field | Means | Does not mean |
|---|---|---|
| `judgeable: true` | the run produced enough signal to say something | the plugin is safe |
| `levels_reached` | how far the phases got (`L0` import, `L1` register, `L2` invoke) | depth of audit coverage |
| `canary_touched: 0` | no planted canary file was read in this run | the plugin never reads secrets |
| `network_attempts: 0` | no `connect`/`sendto` was traced in this run | the plugin cannot use the network |
| `observations: []` | nothing plugin-attributed was recorded | nothing happened |
| `coverage.judgeable: false` | the run is unusable as evidence | the plugin is suspicious |
| `skipped[]` | files/runs excluded, with reason | they were filtered for being bad |

`canary_touched > 0` deserves the same care in the other direction: reading `/tmp/home/.npmrc`
inside a sandbox with fake values is a fact about a path, not proof of credential theft.
The raw `touched_paths` and the phase are part of the fact; read them.

## Selection subsets

`subset` records how the package list was built, so the dataset is not a random sample
presented as a population:

- `redline-head-60` / `redline-head-120` — catalog query `reads credentials/secrets AND has network access`,
  sorted by downloads, top N.
- `redline-head-120-pairs` — the above plus previous versions of the top head packages, for `diff@1`.
- `real-20` / `real-60` / `real-120` / `real-200` — early breadth runs, download-sorted.
- `real-20-l2` — first invoke-phase run.

Rates apply to the subset, not to "all dsh plugins". Say which subset when quoting a rate.

## Immutability and corrections

- A published `data/<date>/` directory is **append-only for that date**. Re-scans go into a new date.
- A wrong row is not edited in place. It gets `superseded_by` (new row) or `retracted` (with reason),
  and an entry in `docs/ERRATA.md`. Both are index-level stamps implemented in `lib/lifecycle.mjs`:
  rows carry `lifecycle: {status, reason, superseded_by, superseded_at, retracted_at}` (legacy rows
  normalize to `active`). Retracted rows leave every count, axis, allowlist and site page but stay
  listed with their reason; superseded rows stay in their dated board and point at the newer row.
  CLI: `dsh-observed lifecycle <supersede|retract|restore|auto-supersede|list>`.
- Regenerating `index.json` is allowed only when the counts would change because evidence files were
  added; the change is recorded in `docs/ERRATA.md` with before/after numbers.
- `allowlist.json` may be regenerated freely — it is a derived view, not evidence. Its `generated_at`
  and `source` block are the record.

## License and citation

Code: MIT. Data: CC0-1.0 — the evidence files may be reused without attribution, and the
`CC0-1.0` field in `index.json` is the machine-readable marker.

If you cite a rate, cite the dataset, the subset, and the date. Example:

> 78/132 packages reached L1 in `dsh-observed` dataset `2026-12-25`
> (subset `redline-head-120-pairs`), scanner commit `<sha>`.

If you cite a package row, cite `package@version`, the tarball hash, and the dataset date.

## What this dataset is not

Not a security index, not a ranking of trustworthiness, not a whitelist, not a vulnerability feed,
and not a statement about any version other than the one recorded.
`allowlist.json` is a mechanical filter (`judgeable` + `≥L1` + `canary=0` + `network=0`) and says so
in its own `criteria` block. Inclusion in it is not a recommendation.
