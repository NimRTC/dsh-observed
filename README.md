# dsh-observed

<img src="assets/icon.png" width="96" alt="dsh-observed icon" align="right">

[![CI](https://github.com/NimRTC/dsh-observed/actions/workflows/ci.yml/badge.svg)](https://github.com/NimRTC/dsh-observed/actions/workflows/ci.yml)
[![Dataset 2026-12-28](https://img.shields.io/badge/dataset-2026--12--28%201000--two--stratum-blue)](https://nimrtc.github.io/dsh-observed/)
[![Live board](https://img.shields.io/badge/live%20board-nimrtc.github.io-green)](https://nimrtc.github.io/dsh-observed/)
[![License MIT / CC0](https://img.shields.io/badge/license-MIT%20%2F%20CC0--1.0-lightgrey)](LICENSE)
[![npm dsh-observed](https://img.shields.io/npm/v/dsh-observed)](https://www.npmjs.com/package/dsh-observed)
[![Open Plugin Market](https://img.shields.io/endpoint?url=https%3A%2F%2Fdshopen.polang.workers.dev%2Fbadge%2Fdsh-observed.json%3Flang%3Den)](https://dshopen.org/plugins/dsh-observed/)

**A dsh plugin that shows what other dsh plugins actually do at runtime.**
Ask it about any package and it answers from a public dataset of runtime evidence —
`Observed` / `Not observed` / `Not covered`, every row reproducible with one command,
never a safety verdict. This repo publishes three things: the plugin, the dataset, and
the sandbox scanner that produces the dataset.

## Install

```bash
dsh plugin --profile web add dsh-observed
```

It is also listed in the Open Plugin Market — <https://dshopen.org/plugins/dsh-observed/>. To install
from there, add `https://dshopen.org/index.json` once as an index source
(Plugins → Experimental → Custom plugin markets → Discover → Add index source), then search
`dsh-observed` in Discover.

Two tools, both answered from the published evidence pages:

| Tool | Answers |
|---|---|
| `dsh_observed_evidence` | evidence-page URL and coverage level for one `pkg@version` |
| `dsh_observed_board` | coverage index for the current dataset date |

The plugin only composes URLs to the published pages — no network calls, no filesystem access,
no scanning, no verdicts. Scanning runs from this repo (`## Use`) on Linux/WSL with `bwrap` + `strace`.

> **Live:** [Board](https://nimrtc.github.io/dsh-observed/) ·
> [Coverage index](https://nimrtc.github.io/dsh-observed/leaderboard/) ·
> [Trust model](docs/TRUST.md) ·
> [Reproduce a row](REPRODUCIBILITY.md) ·
> [Dispute a row](docs/DISPUTES.md) ·
> [Launch copy](docs/DISTRIBUTION.md#7-ready-to-post-launch-copy-dataset-2026-12-28-verified-numbers-only)

`dsh-observed` runs a dsh plugin in a sandbox across three phases (install → load → invoke),
with planted canary credentials, and records what was **observed** — never a safety verdict.
Every page follows three sections: `Observed` / `Not observed` / `Not covered`, each backed by a
reproducible command.

## Why

dsh's plugin ecosystem has ~17k plugins. Discovery exists (the catalog), static disclosure exists
(`dsh-trust-check` and a dozen similar scanners), and a few one-shot dynamic scanners exist.
What does not exist is a **continuously maintained, public dataset** of runtime evidence:
per-package pages, version-to-version diffs, and every claim reproducible with one command.

That gap is the project. It is a data product, not a scanner.

## Status

| Piece | State |
|---|---|
| `DESIGN.md` (design) | v0.2 — competitor facts verified, scope narrowed, two-route L1 plan |
| `ASSESSMENT.md` (competitive + feasibility) | 2026-12-25 |
| CLI (`bin/`, `lib/`) | M0+M1+M2(partial) — install/load/register/preload/invoke phases, `evidence@1` output |
| Control fixtures (`fixtures/ctl-evil`, `fixtures/ctl-clean`, `fixtures/ctl-invoke-evil`) | ✅ verified: evil detected, invoke-evil caught only in invoke phase, clean zero (8/8 tests) |
| L1 fake host (`lib/l1-runner.mjs`) | ✅ minimal ctx/Service/Schema stub; `apply()` registration recorded |
| L1 preload (`lib/preload.mjs`) | ✅ in-process attribution (stack frames under plugin dir = plugin, `node_modules` = dependency); loader reads filtered |
| Real-plugin batch (20 pkgs) | ✅ 2026-12-24: judgeable 20/20, reached L1 15/20 (75%, Wilson95 53–89%); see `scripts/batch.mjs` |
| Real-plugin batch (60 pkgs) | ✅ 2026-12-24: judgeable 54/60 (90.0%, Wilson95 79.9–95.3%), reached L1 42/60 (70.0%, Wilson95 57.5–80.1%) |
| Real-plugin batch (120 pkgs) | ✅ 2026-12-24: judgeable 105/120 (87.5%, Wilson95 80.4–92.3%), reached L1 72/120 (60.0%, Wilson95 51.1–68.3%) — exceeds DESIGN kill threshold (≥L1 ≥50%); 15 unjudgeable retained with reasons. Canary touched: `dsh-plugin-guard`, `dsh-plugin-mgr`; network attempts at load: `dsh-plugin-health`. List: `scripts/specs-real-120.txt` |
| Real-plugin batch (200 pkgs) | ✅ 2026-12-24: judgeable 173/200 (86.5%, Wilson95 81.1–90.6%), reached L1 126/200 (63.0%, Wilson95 56.1–69.4%) — M1 target met; 27 unjudgeable retained. Canary touched (8): `dsh-plugin-guard`, `dsh-plugin-mgr`, `dsh-model-health`, `dsh-efm-integration`, `dsh-plugin-ide-hub`, `dsh-plugin-error-radar`, `dsh-air`, `dsh-plugin-html-report`. List: `scripts/specs-real-200.txt` |
| L2 (invoke, `lib/l2-runner.mjs`) | ✅ captures tool/event handlers from `apply()` and drives each once; invoke-phase strace/preload tagged `phase=invoke`. Real-plugin check (6 pkgs, `scripts/specs-l2check.txt`): all reached L2, observations rose vs load-only (e.g. `dsh-plugin-guard` 9→18) |
| Dataset generator (`lib/dataset.mjs`, `dataset build`) | ✅ batch dir → `data/<date>/<pkg>@<ver>.json` + dated `index.json` (Wilson95 rates, skipped files reported) + top-level manifest. Real check: 20-pkg batch-l2-20 → 20 entries, judgeable 20/20, L1/L2 15/20, 0 skipped |
| Version diff (`lib/diff.mjs`, `diff`) | ✅ `diff@1`: added/removed/count-changed observations (npm timestamp-log paths normalized), canary/network, tool/event surface, phase changes. Real checks: `dsh-plugin-guard` 0.1.0→0.1.1 = no behavior change; `dsh-plugin-health` 2.2.1→3.4.1 = no change (2 common obs, 1 network attempt both) |
| Redline head (60 pkgs) | ✅ 2026-12-25: catalog `reads credentials/secrets AND has network access` (1,297 hits, 776 with npm) sorted by downloads, top 60 scanned full-phase (`scripts/select-redline.mjs`, `scripts/specs-redline-head.txt`): judgeable 53/60 (88.3%, Wilson95 80.2–97.2%), reached L1/L2 35/60 (58.3%). Canary touched (7): `dsh-image-gen`, `dsh-vision-router`, `dsh-config-manager`, `@lemoncat7/dsh-partner`, `dsh-ai4scholar`, `dsh-skill-mcp-panel`, `@lemoncat7/dsh-ssh`; network attempts (4): `dsh-free-search`, `@kenz1117/dsh-ui-usage-billing`, `dsh-blender-plugin`, `@goodandready/dsh-subscriptions`. First dataset: `data/2026-12-25/` (60 evidence files + index, CC0). **Canary figures here are superseded**: the 2026-12-26 PID-attribution re-scan finds 0 plugin-attributed canary touches, because these were toolchain self-reads — `docs/ERRATA.md` |
| Redline head expanded (120 pkgs + 12 prev-version pairs) | ✅ 2026-12-25: top-120 by downloads (`scripts/specs-redline-120.txt`); ranks 61–120 scanned full-phase (judgeable 54/60, L1 39/60, L2 38/60; canary 9, network 5) plus previous versions of top-12 head packages (`scripts/select-pairs.mjs` → `scripts/specs-redline-pairs.txt`, judgeable 10/12). Merged dataset `data/2026-12-25/` now 132 entries (judgeable 117/132=88.6%, L1 78, L2 77). Canary counts from this build are **superseded** by the 2026-12-26 re-scan |
| Stage-2 re-scan (132 rows, per-row provenance) | ✅ 2026-12-26: same subset `redline-head-120-pairs` re-scanned with per-row `provenance` (scanner `16a8fe2`, Node v22.23.5, npm 10.9.9, Ubuntu 22.04 / kernel 6.6.87.2-WSL2, bubblewrap 0.6.1, strace 5.16, concurrency 3) + `evidence-manifest.txt` (sha256 `15027fbc…`). Coverage unchanged: judgeable 117/132 (88.6%), L1 78, L2 77, 15 not covered. **Canary restated: 18 specs → 0 plugin-attributed** (17 `.npmrc` reads re-attributed to npm itself under `toolchain_canary_touched_paths`; 1 opened nothing on re-run). Network: 10 specs / 9 packages (localhost 11, sandbox_dns 7). Allowlist: 68 included / 64 excluded. Board: <https://nimrtc.github.io/dsh-observed/leaderboard/> |
| Top-200 two-stratum (200 pkgs) | ✅ 2026-12-27: `popular` 140 + `redline` 60 disjoint strata by npm weekly downloads (catalog `awesome-dsh-plugin` snapshot 2026-12-23; `scripts/specs-top200-2026-12-23.txt`, `docs/SELECTION.md`). Superseded as board by 2026-12-28 (127 of its rows carry `superseded_by`). Judgeable 181/200 (90.5%, pooled across strata — read per-stratum below, not this number alone); per stratum: popular 128/140 (91.4%, Wilson 86.8–96.3%), redline 53/60 (88.3%, Wilson 80.2–97.2%); L1 138, L2 136, 19 not covered. Canary plugin-attributed: 0 (15 rows record toolchain self-reads separately). Network: 12 specs (localhost 1, sandbox_dns 11). Allowlist: 126 included / 74 excluded. Manifest sha256 `4bee7493…`, scanner `5e6d277`. The 2026-12-26 redline-120 board remains published and tagged |
| Top-1000 two-stratum (1000 pkgs) | ✅ 2026-12-28: `popular` 700 + `redline` 300 disjoint strata from the catalog snapshot 2026-12-24 (17,375 plugins, 9,140 with a pinnable version; `data/2026-12-28/selection.json`, `docs/SELECTION.md`). **Current board**, merged as PR #1 through the 12-item gate. Judgeable 900/1000 (90.0%, Wilson95 88.0–91.7%; read per stratum: popular 632/700 = 90.3%, Wilson 88.1–92.5; redline 268/300 = 89.3%, Wilson 85.9–92.9%); L1 693, L2 685, 100 not covered — by cause: 44 imported undeclared host deps, 39 entry import failed, 12 load phase did not run, 5 missing package. Canary plugin-attributed: 2 specs (`.docker/config.json` at invoke; `.npmrc` at load + invoke — path read, cause not determined); 46 rows record npm toolchain self-reads separately. Network: 57 specs / 57 packages (localhost 116 attempts, other 46, sandbox_dns 0). Allowlist: 635 included / 365 excluded. Manifest sha256 `3118e2e4…` (1000 files), scanner `29030e2`, Node v22.24.0 / Ubuntu 22.04 / kernel 6.8.0-1077-azure / bwrap 0.6.1 / strace 5.16 |
| Static site (`lib/site.mjs`, `site build`) | ✅ dataset → `/leaderboard/` **coverage index** (three axes, sorted by a named quantity, no rank column, no composite score) + `/p/<pkg>@<ver>/` three-section evidence pages (Observed / Not observed / Not covered + reproduce + raw JSON) + `/diff/` pages for multi-version pairs. Real check on current dataset: 1000 evidence pages |
| Allowlist export (`lib/allowlist.mjs`, `export allowlist`) | ✅ mechanical filter over observed facts only (default: judgeable + ≥L1 + canary=0 + network=0), excluded packages listed with per-criterion reasons — not a safety verdict. Real check on current dataset (1000): included 635, excluded 365 (`allowlist.json`) |
| CI (`.github/workflows/ci.yml`) | ✅ ubuntu-22.04 + bwrap/strace + `npm test` (48 tests: 41 platform-independent + 7 sandbox control fixtures that skip, never silently pass, on hosts without bwrap/strace — ctl-evil / ctl-clean / ctl-invoke-evil are the quality red line) on push/PR |
| Trust docs (`docs/`, `REPRODUCIBILITY.md`, `DATASET.md`) | ✅ 2026-12-25 — trust model, dispute/errata process, board vocabulary, 12-item publish gate, issue templates. Per-row provenance (scanner commit/version, Node/npm, OS/kernel, bwrap/strace, timeouts/concurrency) + per-file evidence manifest now generated for new scans; `data/2026-12-25/` rows predate it and say so (see `docs/EVIDENCE.md`, `docs/ERRATA.md`) |
| DSH bundle (`lib/plugin.mjs` + `cordis.patch.yml`, `dsh.bundle.patch`) | ✅ installable bundle registering `dsh_observed_evidence` / `dsh_observed_board` tools (evidence-page lookup, facts only); verified by `test/bundle.test.mjs` (packaging + fake-host registration); real-host install verified 2026-12-25 on dsh `0.3.0-rc.4` — `dsh plugin --profile tmpcheck add dsh-observed` resolved to `+ dsh-observed 0.2.2` (registry install of the published tarball, icon included), the profile lists it under `dsh.profile.bundles`, and `--dump-config` composes `id: dsh-observed` into the tree (isolated `DSH_HOME`, no user profile touched). Real-host registration verified 2026-12-26 on the same dsh `0.3.0-rc.4`: a probe plugin mounted into the booted profile read the live registry back — `dsh_observed_evidence` and `dsh_observed_board` are both present (31 tools mounted in total) and both `execute()` calls returned their URL text, so `apply()` really registers working tools, not just a composed config row |

Live board: <https://nimrtc.github.io/dsh-observed/> ·
coverage index: <https://nimrtc.github.io/dsh-observed/leaderboard/> ·
current dataset `2026-12-28` (`1000-two-stratum`, 1000 rows / 1000 packages, scanner `29030e2`).
npm `dsh-observed@0.2.2` is published (installable DSH bundle + scanner CLI, `engines.dsh` + `engines.node` declared, 512px icon in `assets/`);
the scanner itself is run from the repo (`node bin/dsh-observed.mjs …`) —
see `docs/DISTRIBUTION.md` for launch sequencing.

## Trust & reproducibility

The rule: **if a claim cannot be checked by a stranger, it does not get published.**

| Question a reader should ask | Where the answer lives |
|---|---|
| What exactly is claimed, and what is not? | `docs/TRUST.md` — claims table, threat model, falsification list |
| Can I re-run this row? | `REPRODUCIBILITY.md` — stack, one row in four commands, known non-determinism |
| What does this dataset version mean? | `DATASET.md` — layout, three version axes, field semantics, immutability |
| What does each evidence field mean? | `docs/EVIDENCE.md` — field reference + provenance gaps, stated openly |
| How is the coverage index allowed to be shown? | `docs/LEADERBOARD.md` — naming, axes, fixed vocabulary, no rank column, no composite score |
| What if a row is wrong? | `docs/DISPUTES.md`, `docs/ERRATA.md`, issue template `Evidence dispute` |
| What blocks a release? | `docs/PUBLISHING.md` — 12-item gate (incl. per-stratum rates, no rank column), stage 1/2/3 rollout |
| Which packages are in the 200, and why? | `docs/SELECTION.md` — two disjoint strata, pinned versions, exclusion counts |
| Where does it get published so people see it? | `docs/DISTRIBUTION.md` — channels, sequence, copy blocks, what not to do |
| What is立项'd but not built? | `docs/ROADMAP.md` — decisions that became projects, and the constraint each one must respect |
| Was the tarball on npm built from this commit? | `.github/workflows/release.yml` — a `v*` tag publishes from CI with npm provenance (Trusted Publishing over OIDC, no long-lived token), so the tarball carries a signed attestation naming the commit and the workflow |
| How do I report a sandbox escape or a leaked secret? | `SECURITY.md` |

Four things worth stating in the README itself, because they are the ones most often misread:

1. `Not observed` is not `No`, and `Not covered` is not `No`. Only `Observed` carries a positive fact.
2. A number is only meaningful with its subset, dataset date and scanner commit. Quoting a rate
   without them is not a citation of this project.
3. `allowlist.json` is a mechanical filter over observed facts (`judgeable` + `≥L1` + `canary=0` +
   `network=0`). It is not a trusted-plugin list and must not be consumed as one.
4. The largest `Not covered` group is rows whose entry imports `@deepseek-ai/*` host packages it
   never declared, so nothing loads in the scan copy. Both halves are measured: `not_covered_cause`
   says the scan could not proceed, and — **from the 2026-12-29 dataset on** —
   `host_dep_declaration` says which slot (peer / dev / optional / dependency / none) each
   unresolved package occupies in the plugin's own `package.json`. Rows published before that date
   carry `not_covered_cause` only; the field is absent, not `none`. Read the two together — a
   plugin that declares the host as a `peerDependency` is
   behaving correctly for a host-provided package; the missing declaration is what stops it, and
   it is a packaging fact, not a suspicion. Current counts per dataset date, never pooled:
   `data/<date>/index.json` → `summary.not_covered_by_cause` (and `host_dep_declarations` where
   the date has it).

## Use

Requires Linux (bwrap + strace). On Windows, run inside WSL.

```bash
# one package, install + load phases
node bin/dsh-observed.mjs scan <pkg>[@<version>] --json

# the quality gate: must pass before any dataset is published
node --test test/controls.test.mjs

# batch verification (bounded concurrency; per-package evidence + summary.json/md)
node scripts/batch.mjs --list scripts/specs-real-20.txt --out /tmp/batch-real-20 --concurrency 2
node scripts/batch.mjs --list scripts/specs-real-60.txt --out /tmp/batch-real-60 --concurrency 3
node scripts/batch.mjs --list scripts/specs-real-120.txt --out /tmp/batch-real-120 --concurrency 3

# dataset (batch output -> data/<date>/<pkg>@<ver>.json + index.json + manifest)
node bin/dsh-observed.mjs dataset build --batch /tmp/batch-l2-20 --out data --date 2026-12-25 --subset real-20-l2

# version diff (two evidence files; descriptive only, never a verdict)
node bin/dsh-observed.mjs diff data/2026-12-25/dsh-plugin-guard_0.1.0.json data/2026-12-25/dsh-plugin-guard_0.1.1.json

# static site (dataset -> site/: index + /p/<pkg>/ evidence pages + /diff/)
node bin/dsh-observed.mjs site build --data data --out site

# redline head subset (catalog: credentials+network redline, by downloads)
node scripts/select-redline.mjs /tmp/catalog/package/plugins.json 60 scripts/specs-redline-head.txt
node scripts/batch.mjs --list scripts/specs-redline-head.txt --out /tmp/batch-redline60 --concurrency 3
node bin/dsh-observed.mjs dataset build --batch /tmp/batch-redline60 --out data --date 2026-12-25 --subset redline-head-60

# allowlist export (mechanical filter over observed facts; not a verdict)
node bin/dsh-observed.mjs export allowlist --data data --date 2026-12-25 --min-level L1 --out allowlist.json
```

Output is a single `dsh-observed/evidence@1` object: declarations from the catalog, per-phase
outcomes, observations with syscall and path, canary touch count, network attempts, and a
`coverage` block that says plainly whether the run was judgeable at all.

`judgeable: false` runs are reported and **excluded from every rate**. We publish coverage,
including when it is embarrassing.

## Non-goals

No verdicts. No realtime blocking. No plugin marketplace. No real credentials — only `CANARY…`
values inside a tmpfs. No composite score. No trust score, grade, badge or certification.
No statement about any version other than the one whose tarball hash is recorded.
Not a substitute for reading the source, or for running untrusted code in a real VM.

`bwrap` + `strace` is an observation sandbox, not a containment boundary. See `SECURITY.md`.

## License

Code MIT, data CC0-1.0.
