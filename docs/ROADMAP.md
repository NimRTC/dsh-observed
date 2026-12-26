# Roadmap — projects that are立项, not promises

This file exists so that a decision of the form "this should become a thing" has a home other
than a chat log. An item enters here only when the owner has立项'd it (decided it is worth
doing), and only leaves when it ships or is dropped. Nothing here is dated on someone else's
schedule, and nothing here is a claim about the dataset.

| # | Project | Status | Constraint it must respect |
|---|---|---|---|
| 1 | **Install-time advisory guard** — a DSH hook that, at `dsh plugin add` time, looks the package up in `dsh-observed` and *prints* the evidence page URL plus what the dataset actually observed; it never blocks, never scores, never says "unsafe" | 立项 (2026-12-27), design not started | Advisory only: an uninstallable plugin is a data row here, not a verdict. The guard must show `Not observed` / `Not covered` with the same wording as the site, and must work offline (print the URL, do not fetch). Publishing it must not turn this dataset into a blocklist — see `docs/TRUST.md`, `docs/DISPUTES.md` |
| 2 | **`exp@0.1` internal metric set** — read/write split of `openat` flags, opener attribution, and canary-read ↔ egress correlation on one `-tt` timeline | Running internally in `dsh-observed-exp`, uncommitted, unfed into any dataset | Must stay out of `evidence@1`, out of the published dataset and out of the site until its signal-to-noise is measured. First finding: 0/74 samples with a credential read followed by egress — a result worth having, not yet worth publishing |
| 3 | **Two clean consecutive runs** — the gate the dataset itself is waiting on | 2026-12-29 run in flight, 2026-12-30 to follow | A week with a new self-measurement bug does not count, even if the numbers look fine. Bugs found in this half-day: DNS-as-egress, nominal-vs-effective date. Both fixed before either run |
