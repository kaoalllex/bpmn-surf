---
id: FEAT-0046
title: Review flags inside the editor
priority: medium
status: open
---

## Statement

In edit mode the review paints only the level colours of the opened side's original changes.
The rest of the review is missing there: no ⚠ badges, no ⚠ counter, no notices, no reasons for
the selected element in the properties panel, and no **Wrong flag?** link.

Expected: for the opened side's original changes (the ones the merge request or pull request
made, not the live edits), the editor shows the same review as the view mode:

- the ⚠ badges on flagged elements, and the toolbar's ⚠ counter that steps through them;
- the notices ("No changes detected", "Only the drawing differs", "Only minor changes (N)",
  "N changes hidden by your settings · Show all");
- the reasons block above the selected element's properties;
- Wrong flag? on a reason line, with the same privacy rules (only the rule id, element type,
  dialect and extension version).

Live edits keep their own colouring and precedence, and nothing here touches the user's own
element colours, the undo history or the clean XML download.

## Context

GitHub: [#57](https://github.com/kaoalllex/bpmn-surf/issues/57)

- [FEAT-0040] requirement 11 ("flags inside the editor are a follow-up") and requirement 10's
  exclusion of edit mode, which Plan A introduced for the notices and the ⚠ counter.
- [FEAT-0031] (edit mode): the opened side's review levels are painted by `EditSession` /
  `EditDiffPainter`; `BpmnDiffer#showPanelFindings` and `#wrongFlagLinkFor` return early in edit mode.
- The other DMN decisions of a file stay with [FEAT-0045].

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->
