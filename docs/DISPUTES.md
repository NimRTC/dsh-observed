# Disputes and corrections

A public dataset that cannot be corrected is not evidence, it is an accusation with a timestamp.
This is how corrections happen.

## Who can file

- the package author or maintainer (about their own row);
- any third party (about any row);
- us, about our own mistake.

No account relationship, no prior contact needed. Open an issue with the **Evidence dispute** template.

## What counts as a valid dispute

| Ground | Example |
|---|---|
| Wrong version scanned | row says `1.2.0`, tarball hash belongs to `1.1.9` |
| Tarball mismatch | hash no longer matches npm for that version |
| Misattribution | a `plugin` observation is really the loader, `strace` wrapper, or a dependency |
| Phase mislabel | behaviour attributed to `load` actually occurred during `install` |
| Broken reproduce command | the printed command does not run, or does not produce that file |
| Wording error | a page says "network activity" where the file says "attempts" |
| Arithmetic / index error | counts or Wilson interval do not reconcile with the evidence files |

## What is not a dispute (it is a design issue)

- "my plugin is actually safe" — the dataset never claimed otherwise;
- "this method misses X" — open a **Scanner limitation** issue instead, with a concrete gap;
- "remove my row" — rows are facts about published public tarballs; removal happens only for
  wrong-fact reasons above, or on legal grounds;
- "your threshold should be different" — that is a `DESIGN.md` discussion, not an errata.

## Process

1. **Receipt** — best effort acknowledgement within 7 days.
2. **Check** — we re-download the tarball, verify hash, re-run the row on the documented stack,
   and compare with the published file.
3. **Decision** — within 14 days where possible, on the issue, in public:
   - `corrected` — new evidence row published, old row gets `superseded_by`;
   - `retracted` — row withdrawn with a written reason;
   - `no change` — with the re-run output and the reason the dispute does not hold;
   - `deferred` — needs a stack we do not have, stated plainly.
4. **Record** — every decision lands in `docs/ERRATA.md`, including the "no change" ones,
   so the dispute history is auditable.

No silent edits. If a row changes, the old bytes stay reachable by date.

## Wording of outcomes

Corrections describe the fix, not the motive:

- ✅ "Row republished: the 3 `plugin` file_read observations were traced to the package manager."
- ❌ "Corrected a false accusation against an innocent plugin."

The second sentence is a verdict about intent; the dataset has no basis for it.

## Appeals

If you disagree with a decision, reply on the same issue with new evidence (a re-run, a
different stack, a source reference). A second reviewer re-checks. Reopen, do not restart.

## Legal / takedown

If a maintainer asserts a legal problem (trademark, licensing, personal data in a trace), we
prioritise removal of the disputed artifact over being right, and record it in `docs/ERRATA.md`
as `retracted (legal)`. Evidence files should not contain personal data in the first place —
if one does, that is a bug in our redaction, reported via `SECURITY.md`.
