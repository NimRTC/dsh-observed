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
| 6 | Spot-check 3–5 rows by hand | open the JSON, confirm the claim on the page matches `observations[]` |
| 7 | Scanner commit recorded | dataset/board header names the commit |
| 8 | Disclaimer present | `docs/LEADERBOARD.md` box, verbatim, on every board page |
| 9 | Paths reproducible from the row | `reproduce` runs on the documented stack |
| 10 | No verdict language | grep the site for `safe|unsafe|trusted|malicious|recommend` before deploy |

Items 1–5 are mechanical and belong in CI. Items 6–9 are human and belong in the release checklist.
Item 10 is mechanical: treat a hit as a build failure, not a style nit.

## Release naming

```
dataset:    data/2026-12-25/   subset: redline-head-120-pairs
release:    dataset-2026-12-25-v1
scanner:    dsh-observed@0.1.0+<sha>
schemas:    evidence@1 / dataset@1 / leaderboard@1 / allowlist@1
```

Tag releases with dataset date and scanner commit. A tag that does not name the commit is not a release.

## Rollout stages

**Stage 1 — preview dataset (current)**
Dataset + per-package evidence pages + raw JSON + reproduce commands + this gate.
Label: `preview`, `n=132`, subset named, known gaps in `docs/EVIDENCE.md` stated.
Announce as *early evidence*, never as a result.

**Stage 2 — reproducible release**
Requires the missing provenance fields (scanner commit, Node/npm, OS/kernel, `bwrap`/`strace`,
concurrency, timeouts) embedded per row, plus a manifest with per-file hashes.
Then a stranger can re-run and compare hashes instead of trusting prose.

**Stage 3 — continuously maintained**
Scheduled re-scans, version diffs per package, errata review cadence, dispute SLA met,
published skip reasons. Only here does "dataset" become an accurate word.

Do not skip stages in public messaging. Stage 1 numbers quoted as if Stage 3 exist is the
single easiest way to lose credibility.

## Announcement rules

- Quote the subset and the date every time a rate appears.
- Quote Wilson intervals, or say "interval omitted" — never a bare percentage.
- Never write "X plugins are safe" or "X plugins have no issues".
- Always give the falsification path: `docs/TRUST.md` → "What would falsify a row".
- Say what is not covered: L1/L2 fidelity, install-phase network, sandbox-not-a-VM.

## After publishing

| Cadence | Task |
|---|---|
| per release | re-run controls, regenerate index, diff allowlist, update `docs/ERRATA.md` if any count changed |
| weekly | re-scan the head subset, publish a new date if behaviour moved |
| per dispute | follow `docs/DISPUTES.md`, land the decision in `docs/ERRATA.md` |
| per schema change | bump schema id, note it in `docs/ERRATA.md`, keep old files readable |
