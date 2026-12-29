# Errata

Published facts change here, never silently in the data files.
Newest first. Every dataset-affecting correction gets an entry, including "no change" decisions.

## Format

```
### YYYY-MM-DD — <one-line title>
- Artifact: data/<date>/<file> (or allowlist.json, site path, schema)
- Kind: corrected | retracted | superseded | recomputed | no-change | clarification
- Trigger: dispute issue #N | self-review | CI failure
- Before → After: <numbers or fields>
- Reason: one sentence, factual
- Follow-up: link to new row / errata id, or "none"
```

## Entries

### 2026-12-29 — weekly runs re-picked the population every week, so the headline rate was never comparable
- Artifact: `scripts/weekly.sh` selection step, `index.json` (`churn` block), coverage board header
- Kind: clarification + fix
- Trigger: self-review of run 52429820449 vs 52299730445 (same commit except the repro change, same host)
- Before → After: `judgeable` 912/1000 on one run and 899/1000 on the next, read as instability. Row-by-row over both logs: 129 of 1000 spec strings differed (mostly the same package at a newer version, e.g. `@beacon-ai-labs/dsh-explore@0.6.20 → 0.6.21`), and on the 871 spec strings common to both runs the verdicts were identical — 792/871 judgeable in each, zero judgeable flips, zero level flips. The 13-row difference lives entirely in the 129 re-picked rows (120/129 judgeable in one, 107/129 in the other).
- Reason: the selection was re-derived from a fresh catalog on every run and the specs embed the version of that moment, so each week measured a partially different set of plugins while the page presented the result as week-over-week movement.
- Follow-up: a weekly run now re-measures the cohort recorded in the previous dataset's `data/<date>/selection.json` (`RESELECT=1` is the only way to pick a new cohort, and it requires an entry here), and the new dataset's `selection.json` carries `reused_from`. `index.churn` reports `common`/`added`/`removed`/`same_package_new_version` against the previous dated dataset with `judgeable_rate_on_common`, the board prints the overlap rate as the week-over-week number, and gate item 14 plus `scripts/audit.mjs` enforce it from 2026-12-30. Neither 91.2% nor 89.9% is published.

### 2026-12-28 — 13 rows in the 12-29 / 12-30 scans moved because the host floated, not because the plugins changed
- Artifact: `data/2026-12-29/` (published) vs the 2026-12-30 rescan; scanner `lib/scan.mjs` host resolution
- Kind: clarification + fix
- Trigger: self-review of the 12-30 rescan (opened 2026-12-28, PR #7, not merged)
- Before → After: per-row only — 12 rows `judgeable:false → true` (`@lukstei/dsh-session-handoff@0.3.0-rc.4.2` and `dsh-ppt-maker@2.3.0` went from `host_contract_mismatch` to `L0+L1+L2`), 1 row `true → false` (`dsh-web-search-zhipu@0.1.0`); `tarball_sha256` identical in every case. Pooled judgeable 90.8% → 91.9% is entirely this drift.
- Reason: `host_profile` is the floating range `dsh@0.2.x`, and each scan process resolved `@deepseek-ai/*` from npm independently; a new 0.2.x host published between the two scans added/removed host exports. The same drift hard-failed the 2026-12-30 double-run repro (two hosts, half an hour apart) — the gate was right.
- Follow-up: host is now pinned once per run to a single `@deepseek-ai/dsh` **release** (`lib/host-release.mjs`, `data/<date>/host.json`, `index.host.host_version`, per-row `provenance.host_pin`, gate item 13). The 12-30 rescan was re-run on the pinned scanner; its dataset is the first one carrying a host digest, so the two are never compared as if they shared an environment.

### 2026-12-29 — 2026-12-30 dataset held back: one canary hit would not reproduce (dshmarket)
- Artifact: `data/2026-12-30/` (not published, no PR opened)
- Kind: clarification + fix
- Trigger: CI failure of run 52299730445, gate item 9 (`repro hard mismatch`, canary on one row)
- Before → After: the run measured `judgeable` 912/1000 = 91.2% (Wilson 89.3–92.8%) and three canary rows. `dshmarket@1.89.1` touched `/tmp/home/.npmrc` in the first scan (136 observations) and did not in the second (3 observations); same `tarball_sha256`, same host `@deepseek-ai/dsh@0.4.0-rc.1`, same verdict and levels both times.
- Reason: the plugin's behaviour depended on whether its index fetch succeeded, so the canary hit described that run, not the package. A single-run canary claim that will not reproduce is not publishable as a fact about the plugin.
- Follow-up: `repro compare` now separates verdict fields (must match; still blocks) from behaviour fields (canary/network; a mismatch withdraws the row instead of blocking the run, budgeted at 5% of the sample). Withdrawn rows publish as Not covered / `unstable_between_runs` with `claim_withheld: true`, no level or canary claim, and the observed numbers kept in `reproducibility`. Gate item 9 updated. The 91.2% figure is not published and must not be quoted; the next run supersedes it.

### 2026-12-28 — the first host pin was withdrawn before publication (never online)
- Artifact: nothing published; scanner `lib/host-lock.mjs` (now only the hand-scan fallback)
- Kind: retracted (internal run only)
- Trigger: self-review of workflow run 52243966379
- Before → After: that run measured `judgeable` 829/999 = 83.0% with `undeclared_host_dep` 109 and `host_contract_mismatch` 35, against 908/1000 = 90.8% / 44 / 11 on 2026-12-29. No dataset was published from it and no PR was opened on it.
- Reason: the pin froze the *first* version any plugin asked for, so the host depended on scan order and a 0.2.x-era host was forced onto 0.4.x-era plugins; "host too old to have this export" was then booked as "plugin did not declare a host dependency". The label was ours, the behaviour was the pin's.
- Follow-up: the pin now resolves one whole release (`lib/host-release.mjs`) and a plugin outside it is recorded as `host_out_of_range`, not `undeclared_host_dep`. The 83.0% figure is not a baseline for any week and must not be quoted as one.

### 2026-12-27 — Dataset 2026-12-27 top200 two-stratum supersedes 2026-12-26 as current board
- Artifact: `data/2026-12-27/` (200 rows, subset `top200-two-stratum`), `data/2026-12-27/selection.json`, `data/2026-12-27/evidence-manifest.txt`, `data/2026-12-27/leaderboard.json`, `allowlist.json`, `site/`
- Kind: superseded
- Trigger: self-review (Stage-2 gate, `docs/PUBLISHING.md`; selection per `docs/SELECTION.md`)
- Before → After: current board was `2026-12-26` single-stratum `redline-head-120-pairs` (132 rows: 120 packages + 12 previous-version rows; judgeable 117/132, L1 78, L2 77) → `2026-12-27` two-stratum `top200-two-stratum` (200 rows / 200 packages; judgeable 181/200 = 90.5%, Wilson 95% 86.5–94.7%; L1 138, L2 136; failed/not-covered 19). Per stratum: `popular` 128/140 judgeable (91.4%, Wilson 86.8–96.3%, L1 103, L2 101); `redline` 53/60 (88.3%, Wilson 80.2–97.2%, L1 35, L2 35). Canary plugin-attributed: 0 specs (15 rows record `.npmrc` under `toolchain_canary_touched_paths`). Network: 12 specs/12 packages (localhost 1, sandbox_dns 11, other 0). Allowlist (L1, canary=0, network=0): 126 included / 74 excluded. `manifest_sha256` = `4bee749312a299d26c5c9741552cddc3520fa749acd52c227c670ccb1375b9b5` (200 files); scanner `5e6d277`. The 60 specs shared with `2026-12-26` reproduce identical headline fields (judgeable/canary/network). `git_dirty=true` again reflects CRLF churn in unrelated tracked text files at scan time; `lib/`/`bin/` unmodified, commit pinned via env.
- Reason: broaden the board from the declaration-filtered head sample to the documented two-stratum 200 (redline 60 + popular 140, catalog snapshot 2026-12-23) so pooled numbers are never read as ecosystem rates.
- Follow-up: 2026-12-26 remains published and tagged `dataset-2026-12-26-v1`; weekly re-scan cadence per Stage 3 remains future work.

### 2026-12-26 — Board renamed and de-ranked: `/leaderboard/` is a coverage index; per-stratum rates added
- Artifact: `site/leaderboard/index.html`, `data/2026-12-26/leaderboard.json`, `data/2026-12-26/selection.json` (new), `lib/site.mjs`, `lib/leaderboard.mjs`
- Kind: clarification
- Trigger: self-review (`docs/LEADERBOARD.md`, `docs/PUBLISHING.md` gate 11–12)
- Before → After: page headed "Behavior evidence — coverage axis" with a `#` position column on two tables → headed "Coverage index — behavior evidence", no `#`/position column, each table sorted by one named quantity and saying so; no composite score existed before or after. New `by_stratum` block: for `data/2026-12-26/` the dataset carries a retrofitted `selection.json` (`scripts/selection-record.mjs`, one stratum `redline`, 120 selected specs + 12 previous-version rows in `secondary.previous_versions`), so the page prints `redline: 132 rows / 120 packages / 117 judgeable (88.6%, Wilson 83.3–94.3%)` and labels the pooled figure "pooled across strata". No row, count, or hash changed; `/leaderboard/` URL kept so existing links do not break.
- Reason: a numbered list reads as a ranking even under a caption that denies ranking, and a single pooled rate on a stratified sample changes meaning whenever the mix changes.
- Follow-up: `docs/LEADERBOARD.md` naming section; 2026-12-25 datasets stay without `selection.json` and are marked superseded by the 2026-12-26 re-scan.

### 2026-12-26 — Dataset 2026-12-26 Stage-2 re-scan supersedes 2026-12-25 rows; canary counts restated under PID toolchain attribution
- Artifact: `data/2026-12-26/` (132 rows, subset `redline-head-120-pairs`), `data/2026-12-26/evidence-manifest.txt`, `data/2026-12-26/leaderboard.json`, `allowlist.json`, `site/`
- Kind: superseded
- Trigger: self-review (Stage-2 gate, `docs/PUBLISHING.md`)
- Before → After: 2026-12-25 rows (no per-row provenance; 18 specs counted a canary touch, all install-phase `.npmrc` reads) → 2026-12-26 rows with per-row `provenance` (scanner `16a8fe2`, Node v22.23.5, npm 10.9.9, Ubuntu 22.04 / kernel 6.6.87.2-WSL2, bubblewrap 0.6.1, strace 5.16, concurrency 3). Counts: total 132, judgeable 117 (88.6%), L1 78, L2 77, failed/not-covered 15 — unchanged headline coverage. Canary: 18 specs → 0 specs plugin-attributed; 17 of those rows record the `.npmrc` read under `toolchain_canary_touched_paths` (npm self-read) and 1 (`dsh-skill-mcp-panel@2.4.3`) records no `.npmrc` open in either field on re-run. Network specs: 10 specs / 9 packages (localhost 11, sandbox_dns 7). Allowlist (L1, canary=0, network=0): 62 included → 68 included. `evidence_manifest.manifest_sha256` = `15027fbc82bb2994ca349514084271867b5c077697a8c45068983ebbe6dcc2bd` (132 files). Note: `provenance.scanner.git_dirty=true` is accurate — the working tree was dirty at scan time due to concurrent documentation edits and CRLF churn in the spec list, while the scanner code itself was at `16a8fe2` (pinned via `DSH_OBSERVED_SCANNER_COMMIT`); `lib/`/`bin/` were unmodified.
- Reason: full re-scan with PID-level toolchain attribution and Stage-2 provenance; 2026-12-25 install-phase `.npmrc` touches were an upper bound that included toolchain self-reads.
- Follow-up: none for these rows; weekly re-scan cadence per `docs/PUBLISHING.md` Stage 3 remains future work.

### 2026-12-25 — Dataset 2026-12-25 index recomputed with evidence manifest; subset restored
- Artifact: `data/2026-12-25/index.json`, `data/2026-12-25/evidence-manifest.txt`, `data/2026-12-25/leaderboard.json`, `site/`
- Kind: recomputed
- Trigger: self-review
- Before → After: `subset: null` → `redline-head-120-pairs`; entries gain `evidence_sha256` (132/132), `scanner_commit`/`scanner_version` stay `null` (rows predate per-row provenance); added `evidence_manifest` (`manifest_sha256` = `86115254a0c1ad2794283feeee7da7934522c66caa15dcd39bb10111aae0ed9f`) and board header/disclaimer alignment. Counts unchanged: total 132, judgeable 117, L1 78, L2 77.
- Reason: Stage-2 provenance plumbing landed in the scanner/dataset builder; this refresh recomputes index-level hashes over the published evidence bytes without editing any evidence file in place.
- Follow-up: next full re-scan produces per-row `provenance` (scanner commit, Node/npm, OS/kernel, bwrap/strace, timeouts/concurrency); published rows themselves are superseded then, not edited.

### 2026-12-25 — Dataset 2026-12-25 published as preview
- Artifact: `data/2026-12-25/` (132 rows, subset `redline-head-120-pairs`)
- Kind: clarification
- Before → After: n/a
- Reason: first dataset. `judgeable` 117/132, L1 78, L2 77. Known provenance gaps listed in
  `docs/EVIDENCE.md` (scanner commit, toolchain versions, concurrency not embedded per row).
- Follow-up: provenance fields before any "reproducible release" claim (`docs/PUBLISHING.md`, Stage 2)

---

Nothing else yet. An empty errata file is a claim in itself: no row has needed correction so far,
not that none will.
