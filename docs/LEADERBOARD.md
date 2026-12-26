# Coverage index (board) spec

The board is the most misreadable artifact we publish, so it has the strictest rules.
Read this before adding, renaming, or re-sorting anything on it.

## Naming

Public name: **Coverage index**. `leaderboard` survives only as the JSON schema name
(`dsh-observed/leaderboard@1`) and the `/leaderboard/` path, because links and consumers
already point at them; it is never the visible label.

Use, as the page prints them:

- `Coverage index — behavior evidence`
- `Axis 1 — Max level reached (how deep the run got)`
- `Axis 2 — Attributed observations`
- `Axis 3 — Version history (diff availability)`

Do not use: 安全榜, 安全排名, 可信插件榜, top safe plugins, recommended, certified,
whitelist, "risk score", "trust score", A/B/C grading.

Reason: every number on this board describes *what a sandbox saw once*, not what a package is.
A ranked list invites the opposite reading no matter how the caption is worded, so the layout
must not look like a ranking of quality.

## Three axes, no composite

`leaderboard@1` groups the same rows along three independent axes:

| Axis | Sorts by | What a high position means |
|---|---|---|
| `coverage` | phases reached, judgeable rate | more of the plugin's surface was actually exercised |
| `evidence_density` | plugin-attributed observations per reached phase | more behaviour was attributed to the package |
| `version_history` | number of versions scanned / diff pages available | more version deltas exist to compare |

**Do not sum these.** There is no total column, no weighted score, and no ordinal rank across axes.

**No ordinal column either.** The renderer must not print `#`, `1..n`, or any position counter in
front of rows: a numbered list reads as a placement even under a caption that denies ranking. Each
table prints the quantity it is sorted by as a normal column, and nothing else. Tie-breaks stay
factual (package name). Enforced by `test/publishing-gate.test.mjs` (`no ordinal rank column`).
`evidence_density` in particular is *not* "worse": a plugin that registers 40 web routes legitimately
produces more observations than a theme.

Sorting is allowed only within an axis, with the sort key printed next to the header. Ties break
by package name. Any other ordering requires a new axis with a written definition.

## Required row fields

Every row, without exception:

| Field | Note |
|---|---|
| `package@version` | version always present, never a floating range |
| dataset date + subset | from `index.json` |
| scanner commit | `dsh-observed` commit that produced the rows |
| `levels_reached` | `L0` / `L1` / `L2`, shown as reached, not as a score |
| `judgeable` | `true` / `false`; `false` rows stay visible, greyed, with reason |
| `not_covered_cause` | only for `judgeable: false`: a short label (`needs host-provided @deepseek-ai packages`, `missing package`, `entry import failed`, `load phase did not run`) so Not covered rows can be grouped without reading npm error text. Sits beside the raw `unjudgeable_reason`, never replaces it, and is not a state of its own |
| `host_dep_declaration` | for host-dependency rows (2026-12-29+): per unresolved package, `peer` / `dev` / `optional` / `dependency` / `none`. Show the breakdown next to the cause count — never render the cause as "declares nothing" without it. `dependency` means the scan failed to install it (scan-side gap, fixes itself in a real host); `peer` / `dev` / `none` all fail to import in a clean installed profile, measured 2026-12-26 (see EVIDENCE.md host probe) |
| `canary_touched` | count + `touched_paths` on the row page |
| `canary_plugin_code_touched` / `canary_cli_self_read_paths` | opener split of the line above (datasets 2026-12-29+): plugin code read the file vs only a spawned external CLI did (`docker ps` loading `~/.docker/config.json`). Show both numbers, never merge them, and never render a CLI self-read as "plugin reads credentials". Datasets that predate the split render "not recorded for this dataset" |
| `network_attempts` | count; label it "attempts", never "connections" or "exfiltration" |
| `observations` | count, with `plugin`-attributed count separated from noise |
| `evidence` | link to the raw JSON |
| `reproduce` | the command, verbatim from the file |
| `diff` | link to `/diff/` page if another version is scanned |

Rows without an evidence link must not be rendered at all. If the file is missing, the row is
`Not covered`, not blank.

## Status vocabulary

Only these five states may appear in a status column or badge:

- `Observed`
- `Not observed`
- `Not covered`
- `Failed to scan`
- `Inconclusive`

Forbidden in the UI: safe, unsafe, trusted, risky, malicious, clean, dangerous, verified,
certified, recommended, "no issues".

Colour, if used, encodes the *state* only (`Not covered` grey, `Observed` solid, nothing red/green).
Red-vs-green implies a verdict the data does not contain.

## Header block

Before any row, the page must show:

- total rows, distinct packages;
- `judgeable` count and rate with Wilson 95% interval;
- `L1` / `L2` reached counts;
- `Failed to scan` / `Not covered` counts and the top skip reasons;
- the same Not covered count split by `not_covered_cause` (a count per cause, not a rate), so
  "900 of 1000 judgeable" cannot be misread as "100 plugins did something";
- dataset date, subset name, scanner commit, schema version.

Publishing only the successful rows is a survivorship bias bug, not an editorial choice.

**Rate per stratum.** When the dataset is built from a stratified selection (see
`docs/SELECTION.md` and `data/<date>/selection.json`), the header must not print one pooled
`judgeable` rate as though the sample were simple-random. Report the `redline` and `popular`
strata separately, each with its own denominator and Wilson interval, and label the pooled number
as a weighted artifact of the mix. A pooled rate moves whenever the mix changes, so on its own it
cannot support a year-over-year comparison.

Implemented as `leaderboard@1 → by_stratum` (`lib/leaderboard.mjs`): rows inherit the stratum of
their package, previous-version rows of a selected package stay in that package's stratum,
packages outside the selection fall into `outside_selection`, and the whole object is `null`
when the date directory has no `selection.json` — absence is stated, never guessed. The page
renders it as a `Rate per stratum` table and marks the pooled figure "pooled across strata".

## Disclaimer box (copy verbatim on every board page)

> These rows record what `dsh-observed` observed in a sandbox, for a specific package version,
> on a specific date. `Not observed` does not mean "does nothing"; `Not covered` does not mean
> "nothing to find". Nothing here is a safety verdict, a certification, or an install
> recommendation. Reproduce a row before relying on it: `docs/TRUST.md`.

## Release rules

A board may be published only when:

1. control fixtures pass in CI on the publishing commit;
2. every row links to a raw `evidence@1` file in the same dataset date;
3. the header numbers reconcile with `index.json` (total = entries, judgeable = sum of flags);
4. the disclaimer box is present;
5. the board page is labelled with dataset date + subset + commit.

Adding rows: new dataset date. Re-sorting: allowed at any time, it changes no fact.
Changing axis definitions: new `leaderboard@2`, and a note in `docs/ERRATA.md`.
