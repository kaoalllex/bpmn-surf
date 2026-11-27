---
id: BUG-0053
title: The diff misses changes that alter behaviour (flow endpoints, default flow, DMN rule order, aggregation, …)
priority: high
status: done
---

## Statement

Several changes that can alter how a process runs or what a decision returns produce **no
highlight at all** today. A reviewer looking at such a merge request sees an unchanged
element, or an empty diff, and has no reason to look closer.

Confirmed (an empty diff from the production comparators on otherwise identical files):

- **BPMN — a sequence flow now starts or ends at another element** (same flow id,
  changed `sourceRef` / `targetRef`).
- **BPMN — a gateway's (or activity's) default flow changed** (`default`).
- **DMN — two rules swapped places** under hit policy FIRST (rules are matched by id;
  their relative order is never compared).
- **DMN — the COLLECT aggregation changed** (e.g. SUM → MAX): `aggregation` is not compared.
- **DMN — a rule description was removed** (compared only when both sides have one).

Suspected from the code, to confirm with a test first:

- **BPMN — an element moved into another subprocess** with its own attributes unchanged:
  elements are matched by id across the whole document, and the parent is never compared.
- **BPMN — the order of an exclusive gateway's outgoing flows changed.** Camunda 7
  evaluates the outgoing conditions in XML order, so with two conditions true at once the
  order picks the winner.
- **DMN — a rule entry exists on one side only** (an entry added to a surviving rule):
  unmatched entries are skipped.
- **DMN — `annotationEntry`** is not compared.
- **DMN — more than one decision in a file**: only the first decision (by document order)
  of each side is compared, so a change in another decision, or a reorder of decisions,
  is invisible or compares the wrong pair.
- **BPMN — a change in a second (non-main) process** of a collaboration: only one process
  is walked.

Expected: each of these is reported as a change of the owning element (or of the table, for
order and aggregation), in its property group where one exists.

Out of scope: comparing the diagram layout (`bpmndi:` / `dmndi:`) — see [FEAT-0041].

## Context

GitHub: [#51](https://github.com/kaoalllex/bpmn-surf/issues/51)

Found by an independent review of the [FEAT-0040] requirements, which depend on these
changes being detected: an "only the layout changed" notice would otherwise state
something false (a retargeted flow plus a moved box would qualify), and the routing and
DMN rules of FEAT-0040 would have nothing to match.

Code:

- `src/differ/bpmn/bpmn-xml-comparator.js` `#compareNodesAttributes` (around line 1000)
  skips `targetRef`, `sourceRef` and `default` explicitly; `#CONNECTOR_TAG_NAMES`
  (`bpmn:incoming` / `bpmn:outgoing`) are not compared either (`#compareNodes`, around line
  675). The skip was presumably there to avoid noise from re-wired connectors whose ends
  are themselves reported as added/removed — keep that case quiet (an endpoint change caused
  only by the end element being replaced may still deserve one row, not three).
- `#findMainProcessNode` (around line 481) picks one process.
- `src/differ/dmn/dmn-xml-comparator.js`: `compare()` takes `getElementsByTagName('decision')[0]`
  on each side; `#compareHeader` compares `name` and `hitPolicy` only; `#compareRules`
  matches by id without order; `#compareRuleNodes` (around line 97) compares `description`
  only when the other side has one and skips entries missing on the other side.
- Painting: a table-level change (order, aggregation) needs a target in the DMN view —
  `dmn-diff-painter.js` already paints the hit-policy cell by a dedicated selector
  (`span.hit-policy-value`); aggregation is shown in the same header cell by dmn-js.

Twin paths: Camunda 7 and Camunda 8 fixtures for the BPMN cases (`zeebe:` diagrams use
the same `sourceRef`/`targetRef`/`default`); both directions of Switch branch; edit mode
uses the same comparator through `EditSession.setMrDiff`.

Tests: one comparator unit test per case above, positive and negative (e.g. an endpoint
change vs a pure waypoint edit; a reorder under FIRST vs under UNIQUE — the latter is still a
change of the table, but [FEAT-0040] will level it differently).

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->

### 2026-11-27 · claude-sonnet-5-5 · branch `fix/bug-0053-behavioural-changes`

All listed cases are now detected, each pinned by a test that failed first (GitHub [#51](https://github.com/kaoalllex/bpmn-surf/issues/51); the PR should say `Closes #51`).
- BPMN: flow endpoints and the `default` flow are compared (a replaced end leaves one row); a reordered exclusive gateway is changed; every process of a collaboration is walked (paired by id, then pool, then main by `isExecutable`); an element moved to another subprocess/process is changed (renamed scopes are not moves). Confirmed by failing tests: all of them. The `incoming`/`outgoing` blind spot stays by design.
- DMN: rule order and `aggregation` on the hit-policy cell; one-sided descriptions, entries and `annotationEntry` (painted on the annotation cell); the displayed decision is paired with its counterpart by id, other decisions' changes are only logged by `DmnDiffer` (follow-up FEAT-0045).
- Gateway order: concluded from engine knowledge as the document order of `bpmn:sequenceFlow` for outgoing-flow evaluation; Camunda 7 high confidence, Zeebe medium-high.
- Deliberate expectation change: "pairs the process by id when isExecutable moved" now expects `Process_other` to be marked too.
- Small defect fixed along the way (separate commit): a renamed pooled process listed the same panel group twice per element in `nodeIdToDiffsMap`; groups are now unique per element.
- Known limits: the subprocess an element left is not stroked on the shown side; `bpmn:transaction` / `bpmn:adHocSubProcess` are not scopes for moves; changes in a non-displayed DMN decision are only logged (FEAT-0045); a non-main process whose process id and pool id were both regenerated stays unpaired, so its elements read as moved; a deleted subprocess plus a renamed process in one change gives an asymmetric "moved" answer across Switch branch.
- Edit mode: deleting a sequence flow out of an exclusive gateway and undoing it makes bpmn-js re-append the flow at the end of the process's `flowElements` (checked in `differ-edit-flow-undo.spec.js`), so the exported XML order, i.e. the engine's evaluation order, really changes and the gateway is reported with an outgoing-order change. Kept: the report is correct.
- Key files: `src/differ/bpmn/bpmn-xml-comparator.js`, `src/core/utils.js`, `src/differ/dmn/dmn-xml-comparator.js`, `src/differ/dmn/dmn-diff-painter.js`, `src/differ/dmn/dmn-differ.js`.
