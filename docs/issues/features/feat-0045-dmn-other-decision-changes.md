---
id: FEAT-0045
title: DMN differ — show changes in the decisions that are not displayed
priority: medium
status: open
---

## Statement

The DMN differ renders one decision table. Since [BUG-0053] it compares the displayed
decision with its counterpart by id and detects the other decisions that differ, were
added or were removed (`changedOtherDecisionIds`), but only logs them. Nothing on screen
says another decision changed, and there is no way to switch to it (the DRD button is
hidden).

Expected: a decision switcher or a notice listing the changed decisions, each opening
with the diff painted. Literal-expression decisions are compared only as "differs".

## Context

- [BUG-0053]
- `src/differ/dmn/dmn-differ.js` (`#highlightDiffs`, `#switchToViewTableMode`)
- `src/differ/dmn/dmn-xml-comparator.js`

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->
