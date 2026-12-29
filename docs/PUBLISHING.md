# Publishing a dataset or a board

The gate. Nothing goes public until every line below is true. These are checkable, not aspirational.

## Gate (must all be true)

| # | Check | How |
|---|---|---|
| 1 | Control fixtures pass | `node --test test/controls.test.mjs` on the publishing commit |
| 2 | Full test suite passes | `npm test` |
| 3 | Every row has raw evidence in the same date dir | `index.json` `entries[].file` all exist |
| 4 | Counts reconcile | `total === entries.length`, `judgeable === count(entries[].judgeable)` |
| 5 | Allowlist recomputes identically | `export allowlist` → diff against committed file |
| 6 | Spot-check 3–5 rows by hand | `node scripts/gate-check.mjs --data data --date <date>` prints a deterministic pack (a canary row, a network+dns row, a Not covered row, then a seeded sample): open each evidence file, confirm the header claim is what `observations[]` says, paste the record block into the PR |
| 7 | Scanner commit recorded | dataset/board header names the commit |
| 8 | Disclaimer present | `docs/LEADERBOARD.md` box, verbatim, on every board page |
| 9 | Paths reproducible from the row | `reproduce` runs on the documented stack; first run of a new selection/scale, and every weekly run, is double-run: `repro sample` picks forced canary/network rows + an unjudgeable slice + a per-stratum proportional slice, the sample is re-scanned, and `repro compare` must show `ok=true`. Verdict fields (`tarball_sha256`, `host_pin`, `judgeable`, `levels_reached`) must match exactly. Behaviour fields (canary touched/paths, network attempts/classes) are allowed to disagree on a few rows: those rows are published unjudged as Not covered / `unstable_between_runs` with their claims withheld, and the run fails only when more than 5% of the sample does this (the run, not the plugin, is then the suspect). Byte-identical JSON is not required (`generated_at` moves); observations-count diffs are soft and reported in `data/<date>/repro-report.json`, never hidden |
| 10 | No verdict language | grep the site for `safe|unsafe|trusted|malicious|recommend` before deploy |
| 11 | Stratified sample reported per stratum | `leaderboard.json` has `by_stratum` when `data/<date>/selection.json` exists; if it is `null` while a stratified `specs-*.txt` produced the batch, stop the release |
| 12 | No rank column, no composite | header page has no `#`/position column and no `score`/`rank`/`composite` field (`test/publishing-gate.test.mjs`, `test/leaderboard.test.mjs`) |
| 13 | Host pinned and recorded | `index.host.host_version` names the release (`@deepseek-ai/dsh@x.y.z`), `index.host.digest` is present and equal to the digest of `index.host.packages`, and every row's `provenance.host_pin.packages` is a subset of it. `node scripts/audit.mjs --data <dir> --date <date>` enforces this from dataset 2026-12-30 |
| 14 | Cohort unchanged, churn stated | the run reused the previous dataset's `selection.json` cohort (no silent re-selection; `data/<date>/selection.json` carries `reused_from` when it did), and `index.churn` reconciles (`common + added === total`, `common + removed === previous_total`) with `judgeable_rate_on_common` computed over that overlap. Enforced by `scripts/audit.mjs` from dataset 2026-12-30 |

Items 1–5 are mechanical and belong in CI. Items 6–9 are human and belong in the release checklist.
Item 10 is mechanical: treat a hit as a build failure, not a style nit. Item 11 exists because a
stratified batch summarized with one pooled rate silently changes meaning whenever the mix changes.
Item 12 is already enforced by the two named tests; it is listed here so a manual reviewer does not
have to re-derive it. Item 13 is mechanical (item 6 of the audit) and exists because the host half of
a scan used to float: on 2026-12-28 thirteen rows changed verdict on byte-identical tarballs when a
new `0.2.x` host was published mid-week, which also hard-failed that night's double-run repro. A
dataset without `index.host` cannot tell a plugin change from a host change, so it is not publishable.

The pin is a **release**, not a per-package choice: `scripts/host-release.mjs` reads one
`@deepseek-ai/dsh` release and writes all of its `@deepseek-ai/*` versions to `data/<date>/host.json`
before scanning. A per-package pin was tried first and made the host depend on scan order; it cost
7.8 points of `judgeable` (90.8% → 83.0%) by measuring 0.4.x-era plugins against a 0.2.x host. A
plugin that declares a host range the pinned release does not satisfy is recorded as
`host_out_of_range`, not as `undeclared_host_dep`.

A publishable dataset also has to be about the same rows as last week's. The selection is a
fixed cohort, read from the previous dataset's `data/<date>/selection.json` (not from a
`scripts/specs-*.txt` on disk — those are written per run and not committed, so a fresh
checkout would silently fall back to whatever happens to be in git). `RESELECT=1` starts a new
cohort and needs an ERRATA entry. Two runs of the same commit had already produced 912 and 899
judgeable out of 1000 purely because 129 specs had been re-picked at newer versions — on the
871 common specs the verdicts were identical. So `index.json` carries `churn`, and the number
quoted for week-over-week movement is `churn.judgeable_rate_on_common`, not the pooled rate.
Item 14 below checks it.

## Release naming

```
dataset:    data/2026-12-25/   subset: redline-head-120-pairs
release:    dataset-2026-12-25-v1
scanner:    dsh-observed@0.1.0+<sha>
schemas:    evidence@1 / dataset@1 / leaderboard@1 / allowlist@1
```

Tag releases with dataset date and scanner commit. A tag that does not name the commit is not a release.

## Rollout stages

**Stage 1 — preview dataset (superseded by Stage 2 dataset)**
Dataset + per-package evidence pages + raw JSON + reproduce commands + this gate.
Label: `preview`, `n=132`, subset named, known gaps in `docs/EVIDENCE.md` stated.
Announce as *early evidence*, never as a result. Dataset `2026-12-25` remains published
as the Stage-1 preview; its rows predate per-row provenance.

Announcement is a separate, gated step: nothing is posted until every item above is true, and the
sequence, channels and copy are fixed in `docs/DISTRIBUTION.md`. Distribution before the gate is
how a dataset loses credibility on day one.

**Stage 2 — reproducible release (current dataset `2026-12-28`; label stays Stage 2)**
Per-row provenance (scanner commit, Node/npm, OS/kernel, `bwrap`/`strace`,
concurrency, timeouts) embedded in every row, plus a manifest with per-file hashes
(`evidence-manifest.txt`, `manifest_sha256` in `index.json`).
Then a stranger can re-run and compare hashes instead of trusting prose.
Dataset `2026-12-28` (1000 rows over 1000 packages, subset `1000-two-stratum`,
scanner `29030e2`, 900 judgeable) is the current board and meets this bar.
The earlier Stage-2 datasets `2026-12-27` (200 rows, scanner `5e6d277`) and
`2026-12-26` (132 rows, scanner `16a8fe2`, tagged `dataset-2026-12-26-v1`) remain
published for provenance; the 127 rows those two dates share with `2026-12-28` are
marked superseded, not deleted.
The label is still Stage 2 because the weekly cadence has not been announced — one
merged weekly PR is not a cadence.

**Stage 3 — continuously maintained (machinery in place)**
Scheduled re-scans, version diffs per package, errata review cadence, dispute SLA met,
published skip reasons. Only here does "dataset" become an accurate word.

Implemented: `.github/workflows/weekly.yml` runs `scripts/weekly.sh` Sunday 12:00 UTC
(Sunday 20:00 Beijing) over the top1000 two-stratum selection (redline 300 + popular 700 —
the same 30/70 mix as the 200 dataset). A 1000-spec scan at concurrency 4 took **79 minutes**
on the 4-vCPU runner in the 2026-12-25 rehearsal (an earlier 2.5–3h estimate was pessimistic),
so the PR is open well before Monday-morning (Beijing) review.
It never publishes — it opens a pull request carrying the new dated dataset, previous date
auto-superseded against the new one (`lib/lifecycle.mjs`), and a human merges only after this
12-item gate passes (spot-checks 6–9 are human by design). The cadence is real only once a few
weekly PRs have been merged and announced; until then the honest label stays Stage 2.

**A per-plugin failure is data; a collapsed rate is the environment.** A package that will not
load, imports packages it never declared, or crashes on entry is a row with a reason — the
2026-12-28 rehearsal produced 100 such rows out of 1000 and still finished, because
`scripts/batch.mjs` runs each spec as its own child process. What must not happen is shipping a
week where the scanner itself was degraded (npm unreachable, DNS out, sandbox unusable): the
mechanical gate therefore refuses to open a PR when the pooled judgeable rate drops below 60%
against a 90% baseline, with the message "treat as environment failure, not plugin news".

**Date collisions are refused, not overwritten.** The dataset date is the run's UTC date, so a
re-run on the same day — or a date already used by a hand-cut release — would write a different
subset into `data/<date>/` and replace published evidence. The scheduled run passes
`--next-free-date`: if `data/<date>/index.json` already exists it advances to the next free day,
prints which date was occupied by which subset and how many rows, and the workflow's branch, PR
title and gate all use the advanced date (`scripts/weekly.sh` writes `.weekly-date`). A hand run
without that flag exits 4 instead, so a person cannot quietly rewrite a published date; to
re-cut one, supersede it explicitly.

Do not skip stages in public messaging. Stage 1 numbers quoted as if Stage 3 exist is the
single easiest way to lose credibility.

## Announcement rules

- Announcement only after this gate passes; channels, order and copy live in `docs/DISTRIBUTION.md`.
- Quote the subset and the date every time a rate appears.
- Quote Wilson intervals, or say "interval omitted" — never a bare percentage.
- Never write "X plugins are safe" or "X plugins have no issues".
- Always give the falsification path: `docs/TRUST.md` → "What would falsify a row".
- Say what is not covered: L1/L2 fidelity, install-phase network, sandbox-not-a-VM.

## After publishing

| Cadence | Task |
|---|---|
| per release | re-run controls, regenerate index, diff allowlist, update `docs/ERRATA.md` if any count changed |
| weekly | re-scan the head subset (`.github/workflows/weekly.yml` → PR), publish a new date if behaviour moved; previous date auto-superseded via `lifecycle auto-supersede` |
| per dispute | follow `docs/DISPUTES.md`, land the decision in `docs/ERRATA.md` |
| per schema change | bump schema id, note it in `docs/ERRATA.md`, keep old files readable |
