# Contributing

Contributions are welcome if they make the evidence harder to argue with, not louder.

## The one rule

**No verdicts.** Nothing you add may describe a package as safe, unsafe, malicious, trusted,
clean, dangerous, or recommended. If your change introduces such a word into generated output,
it will be rejected regardless of how accurate you think it is.

The vocabulary is fixed: `Observed` / `Not observed` / `Not covered` / `Failed to scan` / `Inconclusive`,
and `verdict: plugin | toolchain | harness_noise` inside observations.

## Good contributions

| Kind | Requirement |
|---|---|
| New control fixture | must state its expected result, and be asserted in `test/controls.test.mjs` |
| New traced syscall / API patch | must show a fixture it newly catches, and one it must not flag |
| Classification fix | must include the misclassified real row (`package@version`) as evidence |
| New dataset subset | must document the selection query in `DATASET.md` and keep it reproducible |
| Provenance field | additive only; must not change existing observation semantics |
| Doc / wording fix against a real misreading | link the row that was misread |
| Site / UX | must not introduce ranking, colour-coded verdicts, or composite scores |

## Bad contributions

- a scanner rule that only reduces noise by hiding real plugin activity;
- anything that grades, scores, or ranks packages;
- a change that makes a row pass without a raw evidence file behind it;
- "improving" numbers by excluding unjudgeable runs from the published total;
- vendored dependencies, or a new runtime dependency without a stated reason.

## Workflow

```bash
git clone https://github.com/NimRTC/dsh-observed.git
cd dsh-observed
node --test test/controls.test.mjs   # must pass before and after your change
npm test
```

Requires Linux with `bwrap` and `strace` (WSL2 on Windows). PRs that cannot run the control
fixtures will be reviewed but not merged until someone runs them.

## PR checklist

- [ ] `npm test` passes locally;
- [ ] new behaviour has a fixture or a real row demonstrating it;
- [ ] no verdict language in code, docs, or generated site;
- [ ] schema change? bump the schema id and note it in `docs/ERRATA.md`;
- [ ] dataset change? new date dir, no in-place edits to published evidence;
- [ ] docs updated at the point of change (`docs/EVIDENCE.md` for fields, `docs/LEADERBOARD.md` for UI).

## Commit style

One fact per commit where possible. Commit messages describe the observation change, not the mood:

- `parse: attribute /proc reads from spawn wrapper to harness_noise (row: dsh-x@1.2.0)`
- `l2: capture handlers registered via ctx.tool() shorthand`

## Licensing

Code contributions: MIT. Data contributions: CC0-1.0. By submitting, you confirm you have the
right to license the contribution that way. No CLA.
