# Trust model

This page exists so that a reader does not have to trust the project on its word.
Every claim we make about a plugin should be checkable by someone who has never met us.

If a claim cannot be checked, it should not be published.

## What this project claims

| Claim | How you check it |
|---|---|
| A specific tarball was executed in a sandbox | `tarball_sha256` in the row, re-download from npm, compare hash |
| A specific set of syscalls / API calls was observed | Raw `evidence@1` JSON + strace/preload sections, per phase |
| The run reached a given level (L0/L1/L2) | `coverage.levels_reached` plus the phase records that justify it |
| A run was *not* judgeable | `coverage.judgeable=false` + `unjudgeable_reason`, kept in the dataset and excluded from rates |
| The scanner detects bad behaviour at all | `fixtures/ctl-evil`, `fixtures/ctl-clean`, `fixtures/ctl-invoke-evil` run in CI |
| The scanner does not flag a clean package | `ctl-clean` asserts zero plugin-attributed observations |
| The number in the index is real | `index.json` recomputed from the evidence files; every rate has a Wilson 95% interval |
| A version changed behaviour | `diff@1` output between two evidence files, per-package `/diff/` page |

## What this project does **not** claim

- Not a safety verdict. `Observed` / `Not observed` / `Not covered` describe a run, not a package.
- Not a certification, badge, allowlist of trusted plugins, or install recommendation.
- Not a substitute for reading the plugin's source, or for a real VM/container isolation layer.
- Not exhaustive coverage. Unobserved behaviour is normal and expected.
- Not a vulnerability database. We do not triage, score, or assign severity.

## Six pillars

1. **Method published.** Sandbox construction (`bwrap` flags), traced syscalls, canary paths, canary env values, fake-host surface, and path/exec classification rules are all in `lib/` and `DESIGN.md`. Nothing about "how we got the number" is hidden.
2. **Evidence per row.** Every dataset row links to a raw `evidence@1` JSON. Aggregate numbers are derived from those files, not typed by hand.
3. **Coverage published, including the embarrassing part.** Unjudgeable runs are retained with a reason, and excluded from every denominator. Rates ship with confidence intervals.
4. **Control fixtures in CI.** The scanner must catch `ctl-evil`, must catch `ctl-invoke-evil` only in the invoke phase, and must stay silent on `ctl-clean`. A scanner that fails these is not allowed to publish a dataset.
5. **Reproducible inputs.** Package version, tarball SHA-256, host profile, and a `reproduce` command travel with every row. See `REPRODUCIBILITY.md`.
6. **Correction path.** Disputes are public, corrections are versioned, old rows are superseded rather than overwritten. See `docs/DISPUTES.md` and `docs/ERRATA.md`.

## Threat model

Assumed adversary: a plugin author who wants a clean-looking row, or a third party who wants a package to look bad.

| Attack | Mitigation |
|---|---|
| Ship benign code, then change behaviour in a later version | Rows are version-pinned; `diff@1` exists to make version deltas visible; re-scans create new dated datasets |
| Detect the sandbox and stay quiet (canary paths, `/tmp`, CI env vars, no TTY) | Stated as a known blind spot, not as a solved problem. A silent row is not evidence of absence |
| Publish a tarball, then republish different bytes | `tarball_sha256` recorded per row; mismatch invalidates the row |
| Poison a dependency after our scan | Rows are point-in-time; dependency tree is recorded but not continuously re-verified |
| Pressure us to remove an accurate row | Disputes are handled on the record, with reasons; see `docs/DISPUTES.md` |
| Submit a fake "clean" control fixture | Control fixtures are reviewed, and results are asserted in CI, not in prose |

Not defended against: kernel/bwrap escapes, supply-chain compromise of the scanner itself, npm registry compromise, or an attacker who controls the machine the scan runs on. Use a disposable VM for high-risk packages.

## Reading a row correctly

Three words, no more:

- **Observed** — this happened in this run, and here is the syscall or API trace.
- **Not observed** — the phase ran and this did not appear. Says nothing about other phases, versions, or environments.
- **Not covered** — the phase never ran (import failed, `apply()` never completed, dependency install failed). This is the most important state and the easiest to misread.

`Not observed` is not `No`. `Not covered` is not `No`. Only `Observed` carries a positive fact.

## What would falsify a row

Any of the following should make a reader discard the row until it is re-run:

- npm tarball hash no longer matches `tarball_sha256`;
- `reproduce` command, when run on the documented stack, yields a different `levels_reached`;
- the row's observations cannot be traced to a line in the raw evidence file;
- the dataset's `index.json` counts do not reconcile with the evidence files present;
- a control fixture fails in the same commit.

If we find any of these ourselves, the fix goes into `docs/ERRATA.md` and a new dataset date — not a silent edit.
