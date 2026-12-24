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
