# Security policy

This project runs untrusted third-party code in a sandbox and publishes the results.
Both halves can fail, and both kinds of failure matter.

## In scope

**Scanner / sandbox**
- sandbox escape or host write from a scanned plugin (`bwrap` flags, writable mounts, `HOME` handling);
- canary values that are not fake (a real credential entering the sandbox is a incident);
- real credentials, tokens or personal data appearing in a published `evidence@1` file or in the site;
- path/exec classification that attributes harness activity to a plugin, or hides plugin activity as noise;
- command injection through package names, specs, or catalog fields;
- the scanner writing outside its output directory.

**Published artifact**
- a row that misrepresents what the raw evidence contains;
- an allowlist entry that reads as a safety guarantee;
- verdict language ("safe", "malicious") anywhere in generated output.

## Out of scope

- vulnerabilities *in a scanned plugin* — that is the plugin's own advisory process, not ours.
  We record behaviour; we do not triage CVEs.
- npm registry compromise, or a plugin that shipped a malicious tarball after our scan.
  Rows are point-in-time; the hash is the boundary.
- "your sandbox is not a VM" — true and documented. It is a limitation, not a reportable bug,
  unless a concrete escape primitive exists.

## How to report

- Sandbox escape, real-credential leak, or personal data in a published file:
  open a **private** security advisory on GitHub (Security → Advisories), or email the maintainer
  address in `package.json`. Do not open a public issue with a working exploit.
- Misclassification, wording, or a row that does not match its evidence:
  a normal public issue using the dispute template (`docs/DISPUTES.md`).

Include: commit or dataset date, the row or command, the observed behaviour, and the smallest
reproduction you have. If a real credential leaked, say so in the first line — we will purge first
and analyse second.

## What we will do

- Acknowledge within 7 days, best effort.
- For a real-credential leak: treat as an incident — remove the published file, rotate the exposed
  value if it is ours, publish an `docs/ERRATA.md` entry stating what leaked and for how long.
- For misclassification: re-run, correct via a new dataset date, keep the old row for the record.
- Credit reporters in `docs/ERRATA.md` unless asked not to.

## No bounty

There is no paid bounty program. Do not test against infrastructure you do not own.
Running the scanner against your own machine, or scanning a package you maintain, is always fine.

## Hardening expectations, stated plainly

`bwrap --unshare-all` plus `strace` is a strong *observation* sandbox and a weak *containment*
boundary. Do not run high-risk packages on a machine you care about. Use a disposable VM.
