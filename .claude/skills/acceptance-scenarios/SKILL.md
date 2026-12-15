---
name: acceptance-scenarios
description: Use when a user-visible feature or a batch of fixes is accepted on the live sandboxes before its PR — writing the task's scenarios.md (happy path and corner cases, expected results quoted from the task before any run), preparing the sandbox material, walking the scenarios as a tester with a captioned screenshot per step, giving the independent verdict on those screenshots, or re-shooting the steps a fix changed. Requests like "acceptance", "test it like a tester", "walk the scenarios", "verdict on the screenshots". Not for Layer-2 specs or the release smoke (live-check).
---

# Acceptance scenarios

The change walked end to end on the real platforms, by the reviewer who uses the extension,
one screenshot per step: what the developer looks at to judge the UI, and what a person
repeats by hand. Four roles, each a separate session so that nobody judges their own work:
the **author** (writes the scenarios, prepares the material, fixes), the **tester** (walks
and shoots, gives no verdict), the **judge** (a fresh session, preferably another model, who
never ran them) and the **human** (approves the scenarios and the happy path's pictures).
A screen recording comes after, on request: [acceptance-videos](../acceptance-videos/SKILL.md).

## Files (never in the repository)

`~/src/my/bpmn-surf-acceptance/<task>/` (`<task>` = the lowercase code, `feat-0040`):
- `scenarios.md` — English: § Material, § Scenarios, § Shortcuts;
- `scenario-screenshots/<SN-slug>/<NN-step>.png` and `scenario-screenshots/run-log.md`;
- `review/acceptance.md` — the verdict: defects `A1`, `A2`, … ;
- `.work/` — the run scripts (`run-sN.mjs`), contact sheets, probes.

The run scripts use `test/e2e/live/support.mjs` (`launchWithExtension`, the signed-in
profile) and `test/e2e/live/scenario-kit.mjs` (`createRun().step()`, `frame`, `caption`,
`click`, `extensionPage` for the options page). Import them by absolute path from `.work/`.

## Scenarios (author)

- The happy path first: the reviewer opens the change on GitLab, the differ, and what the
  feature serves; then one scenario per alternative, corner case, setting and unchanged
  neighbour the task names — every twin path of AGENTS.md that the change touches (GitLab ↔
  GitHub, rapid ↔ legacy diffs, Camunda 7 ↔ 8, BPMN ↔ DMN, view ↔ edit mode).
- A step is one action of the reviewer. The table: step, action, **must see**, how the run
  confirms it (a text, a colour, a count). What they must see is quoted from the task file
  (Statement, acceptance criteria, Work log) **before** any run: the run checks the task, not
  what the code happens to show.
- § Material: per scenario the sandbox, branch, MR iid / PR number, file and element ids.
- § Shortcuts: everything the live platform cannot produce (a GitLab change list over 1000
  files, a 404 on the changes API, a timing race) and how it is covered instead — a stubbed
  response in the differ tab (below), or the Layer-2 spec that pins it, with its name. A
  shortcut is said out loud, never silent.
- Show `scenarios.md` to the human and wait for the ok before touching a sandbox.

## Material (author)

- Both sandboxes: `gitlab.com/kao.alllex/bpmn-surf-test` (the API token of
  [gitlab-test-project](../gitlab-test-project/SKILL.md): commits and MRs through the API)
  and `github.com/kaoalllex/bpmn-surf-test` (`gh` as `kaoalllex`, push through the
  `github-kaoalllex` ssh alias). Branches `accept/<task>-<slug>` off `main`, one MR / PR each,
  titled `[acceptance <TASK>] …`. Never the frozen demo project.
- Before publishing, run the material through the real comparator and analyzer offline
  (`test/support/review-findings.js#findingsOf` over each base/head pair): every **must see** of a
  level or a reason is then known to hold before a browser starts.
- Then dry-run every script: `FAST=1 node .work/run.mjs S1 …` — no pauses, a minute or two. A
  step that fails on technique (a selector, a wait) is fixed here, not in the tester's run. A
  dry run that contradicts a **must see** is either a defect or a scenario written against
  behaviour the task never asked for (check the code's history before rewording it; say which).
- Leave no dry-run pictures in `scenario-screenshots/`: the tester shoots from a clean folder.

## The runs (tester)

- Happy path only, then stop: the human looks at its pictures. Their remarks are fixed and the
  changed steps are shot again. Then every scenario in one run.
- The run is the script, so the human may let the author's session run it (said in
  `tester-report.md`); the verdict stays with a fresh judge session.
- The signed-in profile (`capture-login.mjs`, `--github`); one script at a time — Chromium
  locks the profile.
- Every step checks its outcome in the page (the text, the colour, the count of
  `.finding-badge`, the notice line) and writes what it found into `shows:`. A failed check is
  reported and the run goes on; it is not retried until it passes.
- The frame goes on what the step is about: a ring per target, and `frame()` refuses one off
  screen. `step(page, { step: n })` keeps the scenario's numbering when a step takes two captures.
- A text shown on demand (a tooltip, a menu) is opened and its text logged: a closed tooltip is
  never judged, and a defect in how it shows hides there (FEAT-0040: a DMN tooltip clipped by its
  table, found only once the step opened it).
- What runs past the viewport (the lower table rows, the whole rule list) is logged whole — every
  row's text, the count of controls off their default — and shot again scrolled to the rest.
- A must-see that something disappears (an outline, a row) turns it on first, so the picture can
  show it going.
- The tester gives no verdict: the run log says what each step showed.

## Verdict (judge)

- A fresh session that never ran the scenarios. Contact sheet per scenario, enough rows for all
  its pictures: `ffmpeg -pattern_type glob -i 'scenario-screenshots/S1-*/*.png' -vf
  "scale=720:-1,tile=4x5" -frames:v 1 .work/sheets/S1.png`. A sheet shows layout; read a
  notice, a tooltip, a colour at full size.
- Each step against its **must see** in `scenarios.md`. Defects in `review/acceptance.md`:
  `A1` severity (what a reviewer gets wrong: a hidden risky change > a wrong colour > a
  layout flaw), scenario and step, expected vs actual, the screenshot. Steps that pass are not
  listed one by one: the count per scenario is.

## Fixes (author)

Each defect through [fix](../fix/SKILL.md): a failing test first (Layer 2 when the differ can
show it offline), then the fix, a separate commit. The test reproduces the live layout, not the
nearest fixture: a tooltip over the *next* row, not over the last one. Re-run only the scenarios
whose steps the fix touches; the judge re-checks those steps. Evidence the judge found partial is
a script change (above), re-shot; when the new `shows:` line settles it by itself (an exact text),
the human may skip the re-check. Record the outcome in the task's Work log.

## Technique (learned on the live harness)

- `page.route` / `context.route` with the extension loaded stops the differ tab's scripts from
  loading (a blank tab). Stub a platform answer by wrapping `fetch` in the differ tab only:
  `context.addInitScript` that acts when `location.href === 'about:blank'`, its mode read through
  `context.exposeFunction`.
- `FAST=1` zeroes every `pause()`: a wait for something the page computes (a recompute, a note
  after an import) polls for it instead, or the dry run reads stale state.
- GitHub re-renders a file header under the pointer: glide to its diff button, then
  `locator.click()`; a raw mouse down/up there may never become a click.
- Read a connection's colour from its `.djs-visual path`, a shape's from the visual's first child.

## Common mistakes

| Mistake | Instead |
|---|---|
| Expected results written from what the screen showed | Quote the task before the run |
| The full run before the human saw the happy path | Happy path, stop, then the full run |
| A screenshot that shows something else than the step | Frame the target; `frame()` fails when it is off screen |
| A step "passes" because nothing threw | Check the outcome in the page and log it under `shows:` |
| The same session runs and judges | A fresh session judges, preferably another model |
| A sandbox branch reused from an older run | A new `accept/<task>-<slug>` branch per run of changed material |
