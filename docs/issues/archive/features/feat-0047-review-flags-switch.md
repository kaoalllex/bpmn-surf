---
id: FEAT-0047
title: One switch that turns the review flags off
priority: medium
status: done
---

## Statement

A reviewer who does not want the review findings of [FEAT-0040] can only switch the eight rule groups
off one by one, and even then the differ is not what it was: the changes table keeps its Level column,
the level counters and the Hide minor / Flagged first toggles, and the summary notices stay. Add one
switch, "Flag changes by level", at the top of the options page's review rules, on by default.

Off, the differ shows a diff as it did before FEAT-0040:
- every change in the Changed colour (no Minor fill, no level);
- no ⚠ badges, no ⚠ counter, no reasons above the properties panel, no "Wrong flag?";
- the changes table without the Level column, the level counters and the Hide minor / Flagged first
  toggles;
- no summary notice ("Only the drawing differs", "No changes detected…", "Only minor changes…") and no
  "hidden by your settings" line;
- the handler scan runs no finding analysis; the handler badges of the navigation (`</>`) stay as before.

The rule levels are kept while the switch is off: on again, the profile is back as it was. The switch
travels in the settings export and import, applies to BPMN and DMN, to every entry point (GitLab, GitHub,
the branch view, the nested tabs) and, once [FEAT-0046] flags the editor, to edit mode.

## Context

- Asked by the human during the FEAT-0040 acceptance: switching every group off leaves part of the
  FEAT-0040 interface on screen.
- The review profile: `src/core/review-rules.js` (`normalizeReviewProfile`), `src/core/settings.js`,
  the options page `src/options/options.js`; the differ reads the profile through `ReviewFindings`
  (`src/differ/shared/review-findings.js`). What renders the findings: `finding-badges.js`,
  `bpmn-differ-view.js#showPanelFindings`, `changes-table-view.js`, `review-notice.js`,
  `dmn-diff-painter.js#markFlags`, the review navigator.
- Twin paths: BPMN ↔ DMN, GitLab ↔ GitHub, Camunda 7 ↔ 8.

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->

### 2026-12-22 · claude-opus-5-6 · branch `feature/feat-0047-review-flags-switch`

The switch is a reserved entry of the review profile, `all: { enabled: false }` (`REVIEW_SWITCH_ID`,
`isReviewOn` in `src/core/review-rules.js`); absent means on. The profile already reaches the storage, the
settings file, the nested tabs and edit mode, so nothing on that path changed.

- Options page: "Flag changes by level" on top. Off, everything below is disabled but keeps its values,
  Reset to defaults included: it would silently turn the flags on.
- Both differs: off, no review analyzer runs. An empty `ReviewFindings` answers Normal for every change and has
  no findings, so the painting, the panel, the badges, the notices and edit mode needed no branch. The
  changed-handler scan still feeds the `</>` badges.
- The changes table without the Level column, the counters and the toggles, in document order. A "Hide minor
  changes" remembered from before hides nothing.

"As before FEAT-0040" was checked against `8dda1d7`, not the parent of the squash commit: the squash also
holds [FEAT-0039] and [BUG-0053]. The comparator fixes made along with FEAT-0040 stay with the switch off,
and so does its readable label on a changed subprocess that also contains a change.

Tests: `isReviewOn` and the export/import round trip (unit), `options-review-rules`, `popup-settings`,
`differ-review-off`, `dmn-review-off`.

Not checked: a live run on GitLab or GitHub; the switch only changes the differ tab, which the Layer-2 specs cover.
