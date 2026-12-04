# Page checker design brief

Dec 4, 2026 · @Chris Ramshaw

## Purpose and principles

Build a checker that helps the team find and understand errors in existing and new Gwella pages. It tutors; it does not fix.

- It says what is wrong and why, with a hint that stops short of the full fix.
- It never changes the code.
- It reports "no automated issues found", never "this page passes".
- It is used for self-checking and as part of QA.

## Scope, users and inputs

The tool checks only the code the team edits inside the CMS shell, pasted into three boxes and checked together:

1. Style block
2. Content inside `<main>`
3. Final script tag

Users have foundational digital understanding, but may not know the specifics of HTML, CSS or JavaScript. The tool is internal and in English only. The proposed form is a single local web page.

## Findings and report

Every finding shows its severity, box and line number, then **What**, **Why** and a **Hint** that stays hidden until clicked.

| Severity | Meaning |
| --- | --- |
| 🔴 | Blocks users, including accessibility barriers |
| 🟠 | Breaks behaviour or layout |
| 🟡 | Tidiness or good practice |

- Findings are ranked by severity.
- Repeats of one mistake are grouped, with every location listed.
- A re-check button shows what has cleared and what is new.
- The tool uses its own message wording, not that of off-the-shelf checkers.
- Each page produces a downloadable report: page name, date, checker and findings.
- Proposed: reports are saved to a shared SharePoint folder as a QA step. There is no automatic central collection for now.

## Rules and messages

The first version has nine rules. Words in {curly brackets} are filled in by the tool.

| Rule | What | Why | Hint |
| --- | --- | --- | --- |
| 🟠 Tag not closed | The `<{tag}>` opened on line {n} is never closed. | Tags work like boxes. If one is left open, the browser guesses where it ends, and later content can land inside it. | Where should this box's contents finish? |
| 🟠 Tags overlapping | `<{tag A}>` closes before `<{tag B}>`, which was opened inside it. | Boxes must sit fully inside one another. The browser will rearrange overlaps, sometimes unexpectedly. | Which box was opened last? Check when it closes. |
| 🟠 Repeated ID | The ID `{id}` appears {count} times. | An ID is a unique name for one item. Links and scripts may find only the first. | Are these really the same thing? Check what points to this name. |
| 🟡 ID doesn't match content | The ID `{id}` doesn't reflect the heading "{heading}". | Misleading names make editing harder, and often show that code was copied and not updated. | Compare the ID rule with this heading. What else uses the old name? |
| 🔴 ARIA points to nothing | `{attribute}` refers to `{id}`, but nothing has that ID. | ARIA gives extra information to assistive technology, such as screen readers. A broken reference loses that information. | What is this control meant to be connected to? Look at that item's name. |
| 🔴 Label replaces visible text | The spoken label "{label}" doesn't include the visible text "{text}". | Screen readers announce the label instead, and voice control users may be unable to select what they see. | Does this need a separate label? If so, how should it relate to the words on screen? |
| 🟡 Unused CSS | The style rule `{selector}` matches nothing in your content. | CSS controls appearance. Leftover rules add clutter and can affect things unexpectedly later. | What was this meant to style? Check whether a script adds it later. |
| 🔴 Clickable item without full support | A `<{tag}>` responds to clicks but is missing {keyboard access / a stated role / key press handling}. | Some people can't use it. You may have inherited this from an older pattern, but it still needs attention. | Try using this page without a mouse. What happens here? |
| 🟡 Skipped heading level | A level {x} heading is followed by level {y}. | Headings form the page's outline, which many people use to navigate. | Is this a section, or a subsection of the one above? Don't choose by size. |

The clickable item rule fires only when support is missing. Adapted controls with full support are not flagged, as upcoming migration work will address them.

**Proposed ID rule, still to be agreed:** `component-heading-words`, lowercase and hyphenated, for example `accordion-professional-requirements`.

- Parts add a suffix, such as `-panel`.
- Repeated headings add `-2`, `-3`.
- Accented letters are simplified in the ID only.
- Long headings are cut to around five words.

## Decisions log

- **Scope of "content":** everything inside the `page-container` div, including that tag (breadcrumb, header, ToC, h1, at-a-glance, sections, back-to-top). The surrounding document shell (head, Bootstrap/Font Awesome links) is out of scope.
- **No shell copy.** The tool checks only the code pasted in and never references the CMS shell.
- **Unused CSS:** scripts are assumed not to add classes. Exception: a small ignore-list of Bootstrap runtime class names (e.g. `show`, `collapsing`) so they are not flagged.
- **Template:** a new version is coming from the builder (better heading hierarchy and IDs). Do not add it as a sample until then.

- **ID convention is recommended, not required.** A name that doesn't look right shows as a "Check this" warning (🟡), never as a definite error. Shell IDs (`page-container`, `header-h1`, `table-of-contents*`, `at-a-glance*`, `breadcrumb-nav*`, `header-img`) are exempt.
- **First build (v0.1.0)** is in `site/`, published to GitHub Pages by `.github/workflows/pages.yml`. It was built before any real fault samples existed, so thresholds are untested against real pages.

### Proposed (not yet agreed)

- ID convention detail: sections `{h2 words}`; components `{component}-{nearest heading words}`; parts `{container id}-{part}-{item words}`. Lowercase, hyphenated, first five words, accents folded, `-2`/`-3` for repeats within a parent. Replaces the `-panel` suffix idea.
- Findings carry a confidence tier: Definite / Check this / Human (checklist only).
- Widen "ARIA points to nothing" to all references. Built as a separate 🟠 "Link or reference points to nothing" rule, labelled "Extra rule" in the tool (covers `href="#…"`, `data-bs-target`, `for`, handler string arguments, and IDs/selectors a script looks for).

## Limits and next steps

Automated checks cannot judge whether a label is helpful or content is structured meaningfully. They may also miss clicks added through JavaScript, or flag harmless ones, so those findings should say "check this". QA therefore keeps a short human checklist, including a keyboard test.

- [ ] Agree the ID rule
- [x] Decide whether the tool holds a copy of the CMS shell (decided: no)
- [ ] Write the human QA checklist
- [ ] Confirm the migration work includes adapted clickable controls
- [ ] Collect real faulty code samples to test each rule
- [ ] Build the first version and run it across existing pages to find the most common errors
