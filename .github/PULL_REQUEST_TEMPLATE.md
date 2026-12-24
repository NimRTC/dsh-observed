## What this changes

<!-- One fact per PR where possible. Which observation, classification, field, or page. -->

## Evidence for the change

<!-- For a scanner/classification change: a fixture with a stated expected result, or a real row
     (package@version) that is currently wrong. For a doc change: the row or sentence that was misread. -->

- Fixture / row:
- Expected before:
- Expected after:

## Checklist

- [ ] `node --test test/controls.test.mjs` passes (ctl-evil caught, ctl-invoke-evil only in invoke, ctl-clean silent)
- [ ] `npm test` passes
- [ ] No verdict language (`safe`, `unsafe`, `trusted`, `malicious`, `clean`, `recommended`) in code, docs, or generated site
- [ ] No composite score, ranking, grade, or badge introduced
- [ ] Schema change? schema id bumped and noted in `docs/ERRATA.md`
- [ ] Dataset change? new `data/<date>/` directory, no in-place edits to published evidence
- [ ] Docs updated at the point of change (`docs/EVIDENCE.md` for fields, `docs/LEADERBOARD.md` for UI)

## Repro

```bash
# command + stack (distro / kernel / bwrap / strace / node)
```
