# ytd-validator (Gwella page checker)

An internal, English-only checker that helps the team find and understand errors in Gwella pages.
It tutors; it never fixes. It reports "no automated issues found", never "this page passes".

Full requirements: [docs/design-brief.md](docs/design-brief.md)

## What it checks
Only code edited inside the CMS shell, pasted into three boxes and checked together:
1. Style block
2. Content inside `<main>`
3. Final script tag

## Planned shape
A single local web page. First version: nine rules (see the brief), findings ranked by severity,
grouped repeats, a re-check diff, and a downloadable per-page report.

## Layout
- `docs/` – design brief and decisions
- `samples/faulty/` – real faulty snippets, ideally one or more per rule
- `samples/clean/` – known-good snippets, to catch false positives

## Open decisions (from the brief)
- [ ] Agree the ID rule
- [x] Decide whether the tool holds a copy of the CMS shell (no)
- [ ] Write the human QA checklist
- [ ] Confirm migration work covers adapted clickable controls
- [ ] Collect faulty code samples for each rule
- [ ] Build v1 and run it across existing pages
