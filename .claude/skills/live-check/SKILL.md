---
name: live-check
description: Use when asked to check the extension live, by hand, end to end or on the test sandbox — "проведи live-проверку", "проверь на песочнице", "ручная проверка", "live check", "does it work on real GitLab" — before declaring done a change to how the extension reads or decorates GitLab or GitHub pages (buttons, file detection, placement), to the differ's navigation or code search, or to how differ tabs open — and before every release or store submission (the release smoke). Not for running unit or Layer-2 e2e tests.
---

# Live check on the sandbox

## Overview

A hands-on check of the **real extension** in a real Chromium, signed in, against
`https://gitlab.com/kao.alllex/bpmn-surf-test`, driven by the scripts in
`test/e2e/live/`. It catches what unit tests cannot: GitLab's live markup,
timing and per-user preferences. It needs Claude, the signed-in profile and
gitlab.com, so it is never a CI gate.

## First: does this change need a live run?

Only what touches **GitLab itself** does: its page, its code search API, or the
browser's handling of the tabs we open. Otherwise the differ tab takes nothing from
GitLab but two XML files: the comparator, the painters, the properties panel, the
changes table, search and edit mode all run the same in the offline Layer-2 harness,
with the real bpmn-js and properties panel (`docs/testing.md`, `test/e2e/*.spec.js`).

| The change is in | Check it with |
|---|---|
| `src/content/` — buttons, file detection, placement, SPA navigation | the unit tests on captured GitLab markup (`gitlab-ui-repo-provider.test.js`; red after `capture-markup.mjs` = GitLab moved its markup), then `catalog/buttons.md` (GitLab); `src/content/providers/github/`, `src/differ/platform/github-platform-client.js`, `src/core/github-changes-payload.js` — the unit tests on captured GitHub markup (`github-dom-scraper.test.js`; `capture-markup.mjs --github`), `pr-button.mjs`, then `catalog/github.md` |
| the differ (`src/differ/`) | the Layer-2 spec of that area (`differ-edit-*`, `differ-prop-group-*`, `differ-highlight-*`, `dmn-*`…): add a case that fails without the fix. For a diagram from a report, pull it first (`gitlab-test-project` skill, "From report to repro") |
| `src/differ/navigation/`, `src/differ/platform/` — dive-in, callers, badges, code search | Layer-2 spec of that area **and** `catalog/differ-navigation.md` (the search is mocked offline) |
| how differ tabs open — `openDiffer`/`openBlankTab` (`src/core/utils.js`), `src/differ/shared/differ-tab-navigator.js` | `mr-button --click`, `pr-button --click`, `branch-button`, `catalog/differ-navigation.md`, and `firefox-smoke.mjs` |
| a browser difference — `scripts/firefox-manifest.js`, the capability checks `docs/conventions.md` allows | `firefox-smoke.mjs`; Edge runs the Chrome build, nothing to add |
| `src/popup/`, `src/background/`, `src/hosts/` | Layer 2 `popup-*.spec.js` and the unit `test/background/service-worker.test.js`; `node test/e2e/live/popup-screens.mjs <scratchpad>` (offline) for the look; the real-page rows in `catalog/github.md`; Chrome's permission dialog by hand |
| the feedback report (`feedback-report.js`, the 💬 button) | Layer 2 `differ-feedback*.spec.js`, then `catalog/feedback.md` (github.com still takes the prefilled form) |
| a release, a store submission | "Release smoke" below |

Asked for a live check of a differ-only change: say so, run the Layer-2 spec, and
report that as the check, not an empty live run.

## Release smoke

Before every release (the `release/vX.Y.Z` PR) and before a store submission, run
this set on the release branch, all against fresh MR iids and PR numbers resolved by kind:

1. The scripted part, ~7 min: `node test/e2e/live/smoke.mjs --shots <scratchpad>/smoke`.
   It resolves the material and runs, ending with one summary row per cell:
   - MR buttons, "Show one file at a time" **on**: bpmn + code (plain and `--legacy`);
     bpmn + dmn, `--click` (plain and `--legacy`); a `.dmn` `--click`; an added, a deleted
     and a renamed diagram; a subprocess change `--click`; code only;
   - the same with the setting **off**: bpmn + code (plain and `--legacy`), bpmn + dmn
     `--click`, many files `--scroll` (plain and `--legacy`); the preference is restored;
   - branch view: a `.bpmn` and a `.dmn` on `main`, a diagram on a branch with a slash;
     the decision-table layout (`dmn-layout.mjs` on the large-table MR); the search
     fallback link (`search-page.mjs`);
   - GitHub signed in: bpmn + code, `.dmn`, rename, the special-characters path reached by
     soft navigation, all `--click`; the narrow window (1150 px); many files `--scroll`;
     code only; a merged PR `--click`, a closed one; a commit and a range `--click`;
     `bpmn-io/dmn-js#852` `--scroll`. Anonymous: bpmn + code and the commit and range
     `--click` on the classic page.
   Then look at the shots: the buttons, and the decision table spanning the window with
   readable cells. A `SKIP` row means the sandbox has no MR/PR of that kind any more.
2. The popup: `popup-screens.mjs <scratchpad>`.
3. Differ navigation: the sandbox's C7 rows of `catalog/differ-navigation.md` (`badges.mjs`),
   run with `--shots`: look at the badges (one look, one height, a listener column per
   element) and at the many-handlers MR's fitted shot (twenty permanent badges on one
   large diagram, none covering another). The demo tours (`record-demo.mjs --no-video`)
   are for re-recording the media, not part of the smoke.
4. GitHub: the rows of `catalog/github.md` that `smoke.mjs` does not run (marked there).
4a. Camunda 8, all of `catalog/camunda8.md`, on GitLab and on GitHub.
4b. Report a problem, `catalog/feedback.md`.
4c. Firefox: `node test/e2e/live/firefox-smoke.mjs --shots <scratchpad>/firefox` (~1.5 min, needs a local Firefox; before an AMO upload too).
5. By hand, for the human: adding a site in the popup (Chrome's permission dialog
   cannot be automated), and the upgrade check from the previous store build.

## Prerequisites

1. Signed-in profile: `node test/e2e/live/diff-mode.mjs` prints `signed in as: …`.
   If it says the profile is signed out, ask the human to run
   `node test/e2e/live/capture-login.mjs` and tick **Remember me**.
2. Sandbox API token: see the `gitlab-test-project` skill (recipes, and why
   nothing about the sandbox's contents is stable).
3. **One script at a time** — they share one Chromium profile.

## The demo project is not the sandbox

`https://gitlab.com/kao.alllex/bpmn-surf-demo` is a **frozen showcase**: the store
reviewer instructions, the README GIF and the screenshots depend on it. Live checks
run on the sandbox. On the demo, run only the read-only scripts
(`BPMN_SURF_PROJECT=<demo url>`) and `record-demo.mjs`. Never "create through the API what is missing" there. It
is also where to answer "does it work signed out?" (`BPMN_SURF_ANONYMOUS=1`). The
rules, the token and the MR lookup are in `test/e2e/live/README.md`, "The demo project".

## Rules

- **Resolve, never assume.** List MRs (`$B/merge_requests?state=all`) and their
  `/changes` at run time and pick MRs by kind. Never reuse iids from memory,
  docs or an earlier session.
- **Restore what you change.** Record `diff-mode.mjs`'s value before, set it
  with `diff-mode.mjs on|off`, and set it back at the end (and confirm it reads
  back). UI and compare view are URL flags (`--legacy`, `--parallel`): nothing
  to restore.
- **New test material only through the API** (`POST /repository/commits`,
  `POST /merge_requests`), never a clone or push.
- **Screenshots go to the session scratchpad**; open each with Read — the
  runner checks structure, you check looks.
- The harness loads the extension from the working tree on every launch: no
  reload step, but it tests *uncommitted* code too.

## Report

Per cell: the command, `RESULT: OK` or the `FAIL` lines, and any screenshot that
looks wrong (what, where). End with the preference values you restored.

## Catalog

One file per area — open only the one the change needs. Camunda 7 is the baseline dialect:
every file except `camunda8.md` runs on C7 material (the sandbox's `order-service/` and
`billing-service/`, the demo project), and `camunda8.md` is the C8 delta, ending with a C7
regression row. The C7 panel groups are Layer 2 (`differ-c7-prop-groups.spec.js`); the C7
badges, listeners and message isolation are in `catalog/differ-navigation.md`.

| Area | File |
|---|---|
| MR and branch-view buttons | [`catalog/buttons.md`](catalog/buttons.md) |
| Search fallback link | [`catalog/search-fallback.md`](catalog/search-fallback.md) |
| Differ navigation (signed in) | [`catalog/differ-navigation.md`](catalog/differ-navigation.md) |
| GitHub | [`catalog/github.md`](catalog/github.md) |
| Camunda 8 (FEAT-0038) | [`catalog/camunda8.md`](catalog/camunda8.md) |
| Report a problem (💬) | [`catalog/feedback.md`](catalog/feedback.md) |

### Areas with no live rows

Highlighting (BPMN and DMN), the changes table, the properties panel, switch branch,
search, zoom, edit mode and the review findings of the XML (levels, notices, the ⚠ counter,
Hide minor, the ⚠ badges) take nothing from the platform but two XML files: their checks
are the Layer-2 specs (`docs/testing.md`), and a live run adds nothing to them. The handler
finding needs the platform's change list: its row is in `catalog/differ-navigation.md`. The popup
is Layer 2 plus `popup-screens.mjs`; the review rules options page is Layer 2
(`options-review-rules.spec.js`). The one exception is the release smoke's look at a
decision table on the real page (`dmn-layout.mjs`, in `smoke.mjs`): cheap, and the owner wants
it seen before a release.

## Common mistakes

- Running two scripts at once: the second fails to open the locked profile.
- Leaving "Show one file at a time" flipped: it is the human's own account
  setting.
- Judging from `RESULT: OK` alone: it says nothing about how the button looks.
- Calling a `page.goto` timeout a FAIL: gitlab.com and github.com stall now and then.
  Re-run that one script once (`smoke.mjs` does it itself); only a second timeout is a finding.
- Expecting `mr-button.mjs --shots` to save anything in "Show one file at a time" mode on an
  MR whose first file is code: only that file is rendered, so there is no diagram block to
  shoot. For shots in that mode pick an MR whose first file is a diagram.
- Looping over flag sets in zsh with an unquoted `$flags`: zsh does not split
  it, the script gets one unknown argument and silently runs the plain rapid
  cell. Loop in `bash -c` or spell each command out. Check the `ui=` in the
  first output line.
