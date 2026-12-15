---
id: FEAT-0040
title: Review findings — change levels, risk flags and a configurable rule profile
priority: high
status: done
---

## Statement

Today every change in a diff looks equally important: a renamed task is painted the same
blue as a changed gateway condition, a layout-only merge request shows an empty diff with no
explanation, and nothing says *why* a change may matter for how the process runs. Users
asked for two things: tell presentation changes from the ones that matter, and point at
changes that may affect behaviour — while keeping everything local in the browser.

This task introduces one mechanism for both, modelled on the code inspections of an IDE:

- **Analyzers** look at the two versions and produce **findings**. The XML diff is the first
  analyzer; the existing "handler changed in this MR" badge becomes the second.
- **Rules** turn changes into findings with a **level** and a **reason**. Rules are data,
  grouped (Routing, Integrations, Labels & documentation, DMN…), and each can be switched off
  or given another level in the settings — the **profile**.
- The **level** decides how a change is shown: hidden, minor, normal, or flagged with ⚠ and
  a reason.

Later analyzers plug into the same core without changing it: layout changes [FEAT-0041],
user-defined rules [FEAT-0042], modelling rules [FEAT-0022], how a handler changed
[FEAT-0044], the process contract between callers [FEAT-0032], findings produced by external
tools [IDEA-0006].

### Requirements — levels

1. Every change is resolved to exactly one level per finding:

   | Level | What the reviewer sees |
   |---|---|
   | **Hidden** | Not shown; counted in "N changes hidden by your settings" |
   | **Minor** | Its own colour for a changed element (presentation changes); can be hidden with a filter |
   | **Normal** | Today's "changed" colour — the default for anything no rule claims |
   | **Warning** | Today's colour + a ⚠ marker with the reason |
   | **Critical** | Today's colour + a ⚠ marker in the critical colour with the reason; listed first |

2. **Nothing is lost.** A change no enabled rule matches is reported as "Other change" at
   Normal. When several enabled rules match the same change, the highest level wins. An
   element's level is the highest of its findings.
3. **Direction stays visible.** Added and removed elements keep the added/removed colours
   whatever their level; the level shows through the ⚠ marker and in the table. Minor
   changes the fill only for a *changed* element.
4. **Honest wording.** Reasons say a change *may* affect something and why ("May change the
   path instances take when no condition matches: the default flow changed"), with the
   before → after values where they help. Nothing ever claims a change *is* safe.

### Requirements — display

5. **Diagram (BPMN)**: fill by direction and level as above; a ⚠ badge on elements with a
   Warning/Critical finding, its reasons in a tooltip that is reachable by keyboard focus as
   well as hover.
6. **Changes table (BPMN)**: each row shows its level and reason(s); counters per level;
   a **Hide minor changes** toggle (off by default, remembered for the viewer; hides minor
   rows, their colouring and their ☼ outline); flagged rows can be sorted first.
7. **Properties panel (BPMN)**: for a selected element with findings, the reasons are shown
   above the property groups.
8. **Toolbar (BPMN and DMN)**: a ⚠ counter of Warning/Critical findings; clicking it goes to
   the next one in a documented order (table order, wrapping), selecting it and revealing its
   side and plane (opening a collapsed subprocess, switching to the side where a removed
   element exists).
9. **DMN**: a flagged rule or column header carries the ⚠ marker with its reasons; a
   table-wide finding (hit policy, aggregation, rule order) sits on the table header.
10. **Notices** replace an unexplained empty or all-minor diff, worded only as strongly as
    the comparison supports:
    - "No changes detected in the compared process/decision";
    - "Only the drawing differs" (layout; see [FEAT-0041] for showing it);
    - "Only minor changes (N)";
    - and, whenever anything is hidden, "N changes hidden by your settings · Show all".
    Not shown for an absent side, a failed load or a single-version view — those keep their
    own states. The "no changes" / "only the drawing" wording requires [BUG-0053] fixed:
    until then a retargeted flow plus a moved shape would qualify.
11. **Edit mode (BPMN)**: the original review markers on the opened side use the same
    levels; live edits keep their own colouring and precedence; nothing here touches the
    user's own element colours, the undo history, or the clean XML download. Flags inside
    the editor are a follow-up.
12. **Analyzer status**: a background analyzer that fails or does not finish says so
    ("Handler analysis unavailable"), rather than looking like a clean result.

### Requirements — profile (settings)

13. A settings page lists all rules as a tree, **groups → rules**, each with an on/off
    checkbox and a level; a group's level is the default for its rules. Search by name.
    "Reset to defaults". Analyzers contribute their own groups automatically.
14. The profile is part of the existing settings export/import. Only the user's overrides
    are stored, so the profile stays small and survives rule additions in new versions.
15. A diff opened from a host page reads the current profile; nested tabs (dive-in, edit)
    use the profile of the review they were opened from.

### Requirements — privacy

16. Computing and showing findings makes no network request beyond what the analyzers
    already need to load files from the user's own GitLab/GitHub. No diagram content
    (names, ids, expressions, paths) leaves the browser.
17. Each built-in finding offers **Wrong flag?**: it opens a pre-filled GitHub issue in this
    project's repository containing only the rule id, the standard element type, the Camunda
    dialect and the extension version. Opening the link sends exactly these fields; nothing
    else is sent. Not offered for user-defined rules (their ids and reasons may be private).

### Built-in rules — the starter set (v1) and the rest

Defaults below; every one is switchable and re-levelable. "v1" marks the small, verified set
to ship first; the rest follow without changing the mechanism. Reasons are drafts.

**Labels & documentation → Minor (v1).** Literal human-readable text with no execution
meaning, scoped by owner type and dialect, not by attribute name alone:
- names of tasks, events, gateways, sequence flows, pools, lanes; group category values;
  text-annotation text; error and escalation *display* names;
- documentation — except on a Camunda 7 user task, where it becomes the runtime task
  description (Normal);
- an association that only attaches a text annotation (adding, removing, re-attaching it);
- DMN: the decision display name, input and output labels, rule descriptions.
Not minor: names that are expressions (`${…}`), message and signal names, error and
escalation codes, ids and references, parameter/variable names, a compensation association
(it wires the handler that undoes work), data associations, and any unknown field.

**Routing.**
- v1 · A sequence flow's condition changed, was added or removed, on a flow whose condition
  is evaluated — Critical. (Not on a flow out of a parallel gateway, or a default flow:
  there it selects nothing.)
- v1 · A gateway's type changed (e.g. exclusive → parallel) — Critical.
- v1 · A default flow was set, cleared or replaced — Critical.
- v1 · A sequence flow now starts or ends at another element — Critical.
- A sequence flow was added or removed — Warning (one finding for a new branch, not one per
  nested field).
- The relative order of an exclusive gateway's outgoing conditional flows changed (Camunda 7
  evaluates them in order; with overlapping conditions the order picks the winner) —
  Warning.

**Integrations.**
- v1 · The implementation changed: Camunda 7 class, delegate expression, expression,
  implementation type, external-task topic; Camunda 8 job type — Critical.
- v1 · The called process or decision changed, or its version selection (binding, version,
  version tag, tenant) — Critical.
- Input/output mappings, call-activity variable passing (including Camunda 8 propagation),
  business key, result variable / decision result mapping changed — Warning.
- Execution/task listener implementation, Camunda 8 job headers — Warning (later).

**Events.**
- v1 · A message or signal name, an error or escalation code, or a Camunda 8 correlation key
  changed on a site in this file; a catch changed between a specific code and catch-all —
  Critical. The reason names the contract ("Message correlation", "Signal broadcast",
  "Error matching") and is attached once to each affected element. An unreferenced
  definition gets no flag.
- An event switched between interrupting and non-interrupting — Critical, only for event
  kinds where both exist (not for error catches, not for compensation boundaries); an
  omitted attribute equals its default (`cancelActivity` / `isInterrupting` = true).
- A timer definition changed (date, duration, cycle, or the kind) — Warning, the reason
  naming the timer kind.
- A boundary event attached to another activity — Critical.

**Execution.**
- Multi-instance added/removed, sequential ↔ parallel, completion condition — Critical;
  collection, cardinality, element variables, Camunda 8 input/output element and output
  collection — Warning. A whole new loop is one finding.
- A script changed (language, resource, body; Camunda 8 FEEL expression / result variable)
  — Warning.
- Camunda 7 asynchronous continuations (before/after), job exclusivity, retry cycle;
  Camunda 8 job retries — Warning. Exclusivity on a synchronous activity is not flagged.

**Migration of running instances.**
- An element where instances can wait was removed, or changed type, in the executable
  process: user task, receive task, intermediate catch event, event-based gateway, call
  activity, Camunda 7 external task and any element with an asynchronous continuation,
  Camunda 8 job worker task, joining parallel gateway; a removed boundary or
  event-subprocess start is a removed *subscription* (its own reason) — **Warning**.
  Reason: "If you migrate running instances, those waiting here need an explicit mapping or
  cannot be migrated." Deploying a new version does not affect running instances by itself;
  the flag must not suggest otherwise. An id replaced by a new element is a removal plus an
  addition — never guess a rename from similar labels.

**DMN.**
- v1 · Hit policy or COLLECT aggregation changed (an omitted hit policy equals UNIQUE) —
  Critical.
- v1 · Surviving rules changed their relative order under FIRST or RULE ORDER — Critical, one
  finding on the table (FIRST may pick another winner; RULE ORDER returns the same matches in
  another order). Not for UNIQUE, ANY, COLLECT. PRIORITY and OUTPUT ORDER are not supported
  by Camunda and get no behavioural claim.
- A rule added or removed — Warning, one finding per rule (not one per entry).
- An input expression, input type, Camunda 7 expression language / input variable, an
  output name or output type changed — Critical (callers may read results by output name).
- An input or output entry of a surviving rule changed, or an entry moved relative to its
  column — Warning.
- A column added or removed — Critical.

**Handler code (second analyzer, v1).** The existing "handler changed in this MR" detection
becomes a finding, "Handler code changed in this merge request" — Warning, with the link to
the handler's diff as today.

### Delivery inside this task

One public issue; internal steps, each shippable:

1. **Typed changes** from the comparators: every difference carries its owner element, the
   field or structural operation (changed / added / removed / reordered / retargeted), the
   base and head values, and the dialect — even where no panel group exists; unknown changes
   keep their evidence. No visible change. Do this together with [BUG-0053].
2. **Core + v1 rules + display** (levels, diagram, table, toolbar counter, notices).
3. **Handler badge as findings** — proves the core is not XML-shaped.
4. **Profile UI** with export/import.
5. **Remaining rules**, the panel line, DMN markers, **Wrong flag?**.

### Out of scope

Layout ([FEAT-0041]); user-defined rules ([FEAT-0042]); profiles shared from the repository
([FEAT-0043]); flags inside the editor (follow-up); any analysis across files.

## Context

GitHub: [#52](https://github.com/kaoalllex/bpmn-surf/issues/52)

### How it keeps today's behaviour (sync vs background)

Today the XML diff runs synchronously once both versions are loaded, before the first
paint (`BpmnDiffer#showMr` / `#showBranch` → `#prepareDiffData` → `#paintDiffs`), and the
changed-handler scan already runs in the background: `#loadChangedHandlers` is started
without `await`, and when it resolves it calls `HandlerNavigator#refreshChangedBadges`
(`src/differ/bpmn/bpmn-differ.js` around lines 285 and 786). The core keeps exactly this
split:

- a **synchronous analyzer** (XML diff, later layout and modelling rules) runs in the same
  place as today, so the first paint is unchanged;
- a **background analyzer** (handler code, later process contract, external findings)
  merges its findings when it resolves, re-rendering only badges, table rows and counters —
  the same thing `refreshChangedBadges` does now. Its failure becomes a visible status
  (requirement 12) instead of the current `console.warn`.

No timeouts or scheduling beyond that: the network calls keep their existing error handling.

### Shapes (non-binding)

- **Finding**: `{ analyzer, kind, level, owner: { file, ref, elementId }, side, reason,
  before?, after?, evidence? }` — `owner.file` lets a later analyzer point into another file;
  `side` is base→head regardless of which side is on screen.
- **Analyzer**: `{ id, catalogue: [{ kind, group, title, defaultLevel, reason }], run(context) }`
  where `run` returns findings (sync) or a promise (background). The catalogue feeds the
  settings tree.
- **Rule** (XML analyzer): `{ id, group, match: { ownerType?, field?, op?, dialect? }, level,
  reason }`. Rules that need more than a field match (default flow, endpoint, removed wait
  state, DMN rule order) are answered by the typed changes of step 1 emitting dedicated
  operations, so the rules themselves stay declarative — and [FEAT-0042] can add rows in the
  same format.

### Current code to build on

- `src/differ/bpmn/bpmn-xml-comparator.js` — `#DIFF_TO_PROPERTY_GROUP_MAP` (diff key → panel
  group), `#IGNORED_DIFF_PROPERTY_GROUP` / `#HEADER_DIFF_PROPERTY_GROUP`; the result exposes
  groups (`nodeIdToDiffsMap`), not keys or values — step 1 adds them. A type mismatch returns
  an empty key list; listener field changes collapse to the listener tag; process-level
  changes are keyed by the pool that holds the process (`changedProcessIds` when pool-less).
- `src/differ/dmn/dmn-xml-comparator.js` — returns selectors, ids and output *labels*; the
  painter matches outputs by label ([UX-0004]: two outputs with one label, or none, break).
- Display: `diff-highlighter.js` (fills, markers, ☼), `changes-table-view.js` (rows per
  visible plane, counters, "N changes inside" rows for collapsed subprocesses),
  `properties-panel-highlighter.js`, `search-panel.js` (prev/next navigation pattern),
  overlay badges in `handler-navigator.js` / `correlation-navigator.js`,
  `dmn-diff-painter.js`.
- Dialect: `src/differ/shared/camunda-dialect.js` picks Camunda 8 if either side looks like
  it. Engine-specific rules must apply to the version they describe (a Camunda 7 → 8
  migration has a Camunda 7 base and a Camunda 8 head).
- Settings: `src/core/settings.js` (`chrome.storage.sync`, versioned export with a format
  gate); reaching the differ page via `diff-params-builder.js` / `differ-params.js`.
- Feedback: `src/differ/shared/feedback-report.js` builds today's general feedback issue —
  the **Wrong flag?** link is a separate, allowlisted builder.

### Open questions

- **Where the profile UI lives.** The popup has no room for a rule tree; an extension
  options page (also needed by [FEAT-0042], [FEAT-0022]) with the popup linking to it is the
  likely answer.
- Whether **Hidden** may apply to added/removed elements, or only to changes of surviving
  ones.
- Counting: the notice counts distinct changed elements across the comparison; table
  counters count visible rows on the current plane; an element with minor and normal
  changes counts once, as normal. Confirm.
- How a mixed properties-panel group (a minor and a normal change in one group) is
  highlighted.
- Final level names and the default levels as a set.
- Reviewers with different profiles see different diffs — mitigated by the "hidden" notice
  and, later, by [FEAT-0043].

### Acceptance (examples, not exhaustive)

- Per v1 rule: a positive and a near-miss fixture pair (Camunda 7 and Camunda 8 where the
  rule applies; DMN for the DMN rules) gives exactly the expected finding, level, reason and
  before → after, on both sides of Switch branch.
- A task renamed and given another job type: one element, level Critical, two findings; with
  **Hide minor changes** on, it stays visible.
- A text annotation re-attached → Minor; a compensation association re-attached → Normal or
  above, never hidden by the minor filter.
- Only shapes moved → "Only the drawing differs"; only a rename → "Only minor changes (1)";
  identical files → "No changes detected…"; a load failure → the existing error state, no
  notice.
- Switching a rule off / re-levelling it changes the next opened diff; reset restores
  defaults; export → import into a fresh profile → identical findings; an older export →
  defaults.
- The handler badge appears as before, now also as a table finding; a failing handler scan
  shows its status.
- The **Wrong flag?** URL contains only the allowlisted fields (test with distinctive
  private names/ids/expressions in the fixture); computing findings makes no request.
- Entry points: a GitHub PR, GitLab rapid and legacy diffs UI (`?rapid_diffs_disabled=true`),
  a repository view, a local comparison, a dive-in and an edit tab each receive the profile.

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->

### 2026-12-15 · claude-opus-5-5 · branch `feature/feat-0040-review-findings` (acceptance)

Accepted on the live sandboxes ([INFRA-0015]): eleven scenarios (GitLab rapid and legacy diffs, GitHub
C8, the notices, the corner cases of the second review, the handler-scan statuses under stubbed platform
answers, edit mode, the profile's reach and its settings file); an independent judge (another model)
passed 50 of 51 steps with no defect and one step's evidence partial. Opening that step's tooltip showed
a defect no earlier test reached: a DMN badge's tooltip was clipped by the table's scrolling container
and covered by the next row's sticky number cell. Fixed in two `fix:` commits — the tooltip of a cell
badge is placed on the viewport (`DmnDiffPainter#markFlags`), and its cell rises above the cells after it
(a selector scoped like dmn-js's own sticky rules, which it must outweigh); `dmn-review-flags.spec.js`
checks every corner of an open tooltip, on a rule over the next row and on a column header by keyboard.
The happy path is recorded as an mp4 (outside the repository). One must-see's confirmation was reworded:
the Wrong flag? link carries the dialect in the issue body, not as a URL parameter (Work log 2026-12-09).

A second independent review of `master..HEAD` reported 12 findings and two observations; all 12 were
confirmed, each by a test that failed before its fix, and fixed in separate commits (one `perf:`, the rest `fix:`):
- A compensation association turned into a note link is no longer Minor: `annotationLink` needs every
  existing version of the association to touch a text annotation.
- DMN: a renamed single table is paired by the fallback only when neither id is a decision on the other side;
  an entry dropped from a rule under a column that stays is recorded (from either side's comparison, so the
  head-oriented analyzer sees both directions); each changed rule cell is painted at the level of the findings
  whose changes carry its key (`ReviewFindings#levelOf(id, key)`), so a hidden entry stays unpainted next to a
  shown description.
- Comparator: in the unordered child match each counterpart matches once, so a second identical listener is a
  change (a reorder of two listeners stays a Warning, as before); a subprocess's own `bpmn:documentation` is
  compared; an exclusive gateway's outgoing flows come from a per-scope index (one `sourceRef` read per flow
  and side instead of one per gateway and flow).
- Handler scan: an unavailable GitLab change list rejects (status `failed`); a list the platform cut
  (GitLab `overflow`, GitHub's page cap) or a changed handler file that could not be read keeps its findings
  and sets status `incomplete` ("Handler analysis incomplete: some changed files could not be read"); a failed
  or incomplete background analyzer suppresses the clean conclusion line.
- A change inside a collapsed subprocess without its own plane: the analyzer returns `owners` (element id →
  displayed owner) and `baseIds` (head owner → the base's owner when only the head has the plane);
  `ReviewFindings` reads them in the subprocess stroke filter (view and edit mode), `idOnSide` and
  `findingsOnSide`, which merges two elements shown on one shape.
- A filled subprocess that also takes the container stroke keeps its label in the fill's text colour
  (`DiffHighlighter.FILLED_LABEL_MARKERS`); edit mode was not affected (a fill layer wins over stroke-only).
- The changes table leaves Type out of a row when the changes with no group are all hidden
  (`hiddenGroupsOf` now names `null`).
- Settings writes run under the Web Lock `settings`, so the popup and the options page cannot overwrite each
  other's change; the test harness installs a `navigator.locks` shim (`createLockManager`).

Observations: the DMN viewer threw when a literal-expression decision came first in a file without a DRD
(pre-existing) — it now opens the first table view, a separate `fix:` commit. Whitespace inside CDATA at a
text boundary was left as is: the review itself asked to settle the expected treatment per field first.

Not checked: a live run on the sandboxes (the GitLab change-list rejection and the incomplete status are
covered by unit tests over the production client with stubbed responses), the GitHub PR by hand, Firefox
(Web Locks are available from Firefox 96; the AMO build requires 140). `npm test` 2430 passed; the full
`npm run test:e2e` 454 passed, none flaky or skipped.

### 2026-12-14 · claude-opus-5-5 · branch `feature/feat-0040-review-findings`

An independent review of the branch reported 17 findings; all were confirmed, each by a test that failed
before its fix, and fixed in separate commits (one `test:`, one `perf:`, the rest `fix:`):
- The handler analysis rejects a parse error with `ConsoleLog.describeImportError`, so the document text never
  reaches the feedback report's log tail.
- Comparator: text split by CDATA or a comment (or present on one side only) is compared as one value — a
  changed condition no longer reads as "No changes detected"; a set-matched child pointing at a changed
  message (error, escalation, signal, category value) is compared with its pair; a called element's variable
  propagation keeps its own panel group inside a set match or a paired container.
- DMN: the reverse direction is compared from the shown decision's counterpart only (`counterpartId`, else an
  empty diff): no crash on a base without a table, no other decision's rows counted; output headers are
  found by position (`outputIds`) — dmn-js gives them no id, so the ⚠ marker used to sit in rule 1's cell.
- Settings: every save goes through one strict read (`updateSettings`), so a failed read writes nothing; an
  import is one write (`saveImportedSettings`); the options page follows `chrome.storage.onChanged`.
- Review display: an element with a hidden finding next to a shown one counts as hidden (Show all offered,
  its group left out of the table row); a renamed pool-less process, DMN table or decision keeps its review
  on the base side (`pairedIds` → `aliases`, `ReviewFindings#idOnSide`); the ⚠ navigator keeps its finding
  when a late result reorders the list; a handler finding without a shape goes to the shape that shows it;
  while the handler scan runs, "No changes / Only the drawing / Only minor" reads "Handler analysis in
  progress…" (no timeout); a hidden condition change is drawn unchanged; a joining gateway's incoming flows
  are counted once per comparison.
- `differ-review-levels` "does not paint a panel group whose changes are all hidden" hid `other.change` while
  the async edit is claimed by `execution.async`; it now hides that rule after a positive run. The DMN
  "marks and reveals flagged column headers" spec asserted the body cell and now asserts the header.

Known limits: the handler analysis keys a renamed pool-less process's own listeners by each side's id (two
one-sided findings).

Live check on the sandbox: the handler finding row (`badges.mjs --mr` on the C7 model-changes MR) — ⚠ beside
the changed listener badges of `ValidateOrder` and the pool, no "unavailable" or stuck "in progress" notice.
The rest of the changes take nothing from the platform but the two files and are covered by Layer 2.

Not checked: the same diagram from the GitHub PR by hand; Firefox. `npm test` 2411 passed; the full
`npm run test:e2e` 446 passed, none flaky or skipped.

### 2026-12-09 · claude-opus-5-5 · branch `feature/feat-0040-review-findings`

Delivery step 5 shipped: the remaining built-in rules, the reasons in the properties panel and
**Wrong flag?**. Steps 3–4 were recorded in the previous entry. With the live check done the task is
closed; GitHub #52 closes with the PR (`Closes #52`). The flags inside the editor go to [FEAT-0046].

Live check on the sandbox (signed-in harness profile): a GitLab MR in the rapid and the legacy diffs UI,
a GitHub PR in the classic (anonymous) and the new (signed-in) Files changed, a repository view with a
dive-in, an edit tab, and a DMN MR. The ⚠ counter, badges, table reasons and the selected element's
panel reasons showed on every review page; the edit tab showed the diff colours and no review. A rule
re-levelled on the settings page (Critical → Minor) changed the next diff (⚠ 5 → ⚠ 4, the row moved
below the flagged ones). Wrong flag? opened `issues/new` with only `title` and `body`; signed in to
GitHub the form was filled with the rule, the element type, the dialect and the extension version only
(signed out, GitHub keeps both in the login's `return_to`). A click on the element the navigator or
the table already selected deselects it: diagram-js toggles the selection on a click, as before.

Rules (`src/core/review-rules.js`; the catalogue is the reference):
- Routing: added or removed flows, condition order. Integrations: variable mappings and result
  variables, listeners, job headers. Events: interrupting / non-interrupting, one timer row per kind,
  boundary attachment. Execution (new group): multi-instance, multi-instance data, scripts, asynchronous
  continuations and retries. Migration of running instances (new group): removed or retyped wait states,
  removed event subscriptions. DMN: rules, columns, input expressions and output names, entries.
- The matcher key `group` (the change's panel group) serves nested values with no owner of their own.
- Comparator and analyzer facts the rules read: `evaluationOrderChanged`, `interruptible`,
  `loopOnBothSides`, `asynchronous` (comparator `#stamp`, merged into a record's own context) and
  `baseWait` (`BpmnXmlAnalyzer.baseWaitOf`, from the base element only).
- Changed v1 rows: a send task is a message site for `events.message`; `dmn.hit-policy` counts an
  aggregation only under COLLECT on either side.
- The properties panel shows the selected element's reasons in one block above the properties
  (`BpmnDifferView#showPanelFindings`, text only, none for Other change); `ReviewFindings.describe` is
  the one reason text shared with the table and the badge tooltip.
- **Wrong flag?** (`WrongFlagLink`): a plain link to a pre-filled GitHub new-issue form; the only data are
  the rule id, the standard element type, the dialect and the extension version, each from an allowlist
  (`unknown` otherwise); `rel="noopener noreferrer"`; only for a built-in rule other than Other change;
  in the table, the panel block and the ⚠ navigator's status (BPMN) and the navigator (DMN); never in a
  tooltip, never in edit mode.

Decisions:
- No rule was left out: "Migration of running instances" reads only the two documents (the base element's
  tag, a few attributes, its incoming flows and the process's `isExecutable`) and says what a migration
  would need, never that deploying moves instances. Listener implementation and C8 job headers ship here.
- Condition order is not limited to Camunda 7: both engines evaluate an exclusive gateway's conditions in
  document order (the comparator already says so).
- Timers get one row per kind, so the reason names the kind; changing the kind gives two Warning findings.
- A one-sided FIRST / RULE ORDER still fires `dmn.rule-order`, as the v1 COLLECT → FIRST test does; the
  symmetric UNIQUE → FIRST case is pinned.
- A whole multi-instance loop added or removed, with its async flags and retry cycle, is one Critical
  finding. A removed wait state in a non-executable process, or in the non-executable pool of a
  collaboration, gives no migration flag. A migration finding is classified by the changed element itself,
  not by the displayed owner it moved to.
- Wrong flag? sits on the reason lines and the navigator, not in tooltips. The dialect sent is the
  comparison's (`c7`, `c8` or `c7 → c8`), not the panel's. An older tab without an extension version, or
  an element type outside the standard list, sends `unknown`.
- The panel block follows `findingsFor(id)`, not the shown side, so a finding that exists on one side
  only (a handler change) also shows when the same element is selected on the other side; the ⚠ badge
  uses `findingsOnSide`. Left as is.
- The e2e privacy pair `privacy-base.bpmn` / `privacy-changed.bpmn` is new, because `camunda-base.bpmn`
  has no diagram section; the comparator baseline gained four entries for it (the pair in both orders and
  each file against itself), no existing entry changed. `delayScan` moved to `test/e2e/support/boot-differ.js`.

Known limits:
- A DMN Minor or Normal finding has no reason display, so it has no Wrong flag? either.
- Clicking Wrong flag? inside a table row also selects the row (the click bubbles up); harmless.
- Flags inside the editor (badges, counter, notices, panel reasons, Wrong flag?) are [FEAT-0046].
- A type change of an event-based or joining parallel gateway is claimed by `routing.gateway-type`
  (Critical), so the migration reason is not shown for it (one winner per claim; the change is still shown).
- A removed sequence flow without its own shape inside a collapsed subprocess is moved to the subprocess
  and falls to Other change, not `routing.flow-added`.

Fixed along the way (separate `fix:` commits):
- The analyzer's duplicate filter keyed a claim without its rule ids, so two removed shapeless children of
  one collapsed subprocess with the same tag collapsed into one claim, and the first in document order
  decided the wait-state context; the key now includes the claiming rules.
- `17ca8a9`: a value nested in an input/output parameter or a listener's script carries its entry's key,
  so the panel paints Inputs / Outputs or the listener group.
- `1ec9148`: an explicit `isSequential="false"` is no change.
- `3af8907`: migration classifies the removed element itself, not its drawn owner.
Comparator baselines regenerated in `1ec9148` and the fixture-pair commit; no existing entry changed.

Older specs pinned with `reviewProfile: { <rule or group id>: { enabled: false } }`, no assertion loosened:
- `differ-review-flags`: "keeps one badge per element across re-renders" (`integrations.mappings`) and
  two tests under `execution`.
- `differ-review-handlers`: the side-switch case (`routing.flow-added`).
- `dmn-review-flags`: "switches to the side that has a flagged rule" (`dmn.rule-added`) and "marks and
  reveals flagged column headers" (`dmn.column-definition`).
- Rewritten v1 unit tests: a user task becoming a service task (now the migration positive, with a fresh
  near miss), a changed C8 retries, `propagateAllChildVariables` and `resultVariable` (now the new
  positives, with fresh near misses), and `review-rules-labels.test.js` "an output name is a normal change"
  (now "an output name is not a label", asserting `dmn.column-definition` Critical). Also adjusted:
  `options-review-rules` (the new group headings and the "condition" search), `differ-review-panel` (the
  link text), `differ-review-privacy` (a wider head).

Controller rulings recorded in the task reports: the root-reasons panel test uses a process-level
execution listener, because an Other change shows no reason line at any level; the C8 "timer boundary
inserted" case is a fixture insertion on both sides with `cancelActivity` added in the head; the
retry-cycle-inside-a-loop case is critical only because it sits inside the loop; the symmetric directions
of the carried near-miss tests are asserted by `expectFinding`, which runs both directions.

Not checked: the demo projects (the live check ran on the sandbox, which carries the same kinds of
change); a Firefox run. The Layer-2 test `flags an added rule and an added column with the default
profile` and the edit-mode panel test were not observed failing before the code (absence/positive
written with it).

### 2026-12-09 · claude-opus-5-5 · branch `feature/feat-0040-review-findings`

Delivery steps 3–4 shipped; step 5 remains, so the task stays open. GitHub #52 stays open.

Step 3, the handler code as findings:
- `HandlerAnalyzer` (`src/differ/navigation/handler-analyzer.js`) is the second analyzer (id `handlers`): it
  turns the changed-handler scan plus the handler and listener keys of both versions into claims of one
  rule, `handlers.changed` — group "Handler code", title "Changed handlers", Warning, reason "Handler code
  changed in the compared changes"; the notice names the analyzer "Handler analysis".
- One scan, two consumers: `BpmnDiffer#loadChangedHandlers` hands the same promise to the `</>` badges
  (unchanged) and to `ReviewFindings#track`. The finding adds the ⚠ badge, the counter entry and the
  notice count; a failed scan shows "Handler analysis unavailable". Branch view never starts it.

Step 4, the profile UI:
- Storage: `settings.reviewProfile` in `chrome.storage.sync` (`loadReviewProfile` / `saveReviewProfile`,
  overrides only, always normalized); `App#openDiffer` reads it on click and sends it in the differ params.
- The settings file carries `reviewProfile`; the format stays 1, a file without it or with a malformed one
  imports as `{}` and the rest of the file still imports.
- The options page (`src/options/`, `options_ui`, opened in a tab, reusing the popup's styles) and the popup's
  "Review rules ↗" row that opens it; the popup's export message and Settings file hint name the review rules.

Decisions:
- The reason names neither a merge request nor a pull request: GitLab and GitHub share it.
- The handler finding sits on the element as the review vocabulary names it (moddle types become XML tag
  types); a process's own listeners go to the pool that shows it, a pool-less process keeps them on its
  root (counted and navigable, no badge, as Plan A's root findings).
- The result repaints the side on screen in place (no import, so the zoom and the selection stay), queued
  on the re-show chain and only while a view-mode diff is painted (`#diffPainted`), so a side switch or a
  Hide minor toggle in flight ends on the side shown last, and an absent side or a failed import repaints
  nothing. In edit mode `track` still runs and nothing repaints. "Show all" now repaints in place and then
  re-imports — harmless double work, left as is.
- A Hidden `handlers.changed` hides only the finding, never the `</>` badge. A switched-off rule's changes
  become Other change at Normal (requirement 2), so the page's help text says Hidden is the way to silence.
- The settings page: a group has an on/off checkbox and a level ("Rule defaults"); a rule's checkbox shows
  its effective state and stores an override only where it differs from the group; a rule's empty level
  reads `Group default (<level>)`; the Other group has no switch and Other change no checkbox; search
  matches the rule title or id; "Reset to defaults" stores `{}`. Every change re-reads the stored profile,
  applies itself and saves, so ids of a newer version are kept; an `aria-live` status says "Saved" or the
  error. Diff tabs already open keep the profile they were opened with. The colour scheme stays in the
  popup.

Fixed along the way (a separate `fix:` commit): the re-show queue became an async chain that does nothing
after a failed load, and a DMN "Show all" now holds for every decision of the file.

Known limits:
- In a Camunda 7 ↔ 8 migration diff the handler keys are read with the tab's one dialect, so the other
  dialect's keys are not matched — the same limit as the `</>` badge.

Remaining: step 5 (the remaining rules, the reasons line in the properties panel — requirement 7, **Wrong
flag?** — requirement 17), and the items carried into it by the previous entry.

Not checked: the live check on the demo and sandbox projects (still pending for all steps; the handler
finding's row is in the live-check catalogue, not yet run); the options page's rejected-save path (a
storage error) has no test; GitHub handler findings are covered only through the fake platform client.
`npm test` 2267 passed; the full `npm run test:e2e` 424 passed, none flaky or skipped.

### 2026-12-09 · claude-opus-5-5 · branch `feature/feat-0040-review-findings`

Delivery steps 1–2 shipped; steps 3–5 remain, so the task stays open. GitHub #52 stays open.

Step 1, typed changes: both comparators return `changes`, one record per difference (owner element,
owner type, field or operation, values, group, context, `ref` for a change inside a referenced
definition, `evidence` for the unclassified), plus `layoutChanged` and `subProcessChangedIds` for BPMN.
The fields the differ already used are pinned by comparator baselines (`test/fixtures/comparator-baseline/`),
generated from the comparator before this task; no fix below changed an existing entry.

Step 2, core, v1 rules and display:
- `src/core/review-rules.js`: the levels, the rule groups, the v1 rows (labels and documentation at Minor;
  routing, integrations, events and DMN at Critical; `other.change` at Normal), the profile normaliser and
  the matcher. `BpmnXmlAnalyzer` / `DmnXmlAnalyzer` turn the typed changes into base → head claims;
  `ReviewFindings` resolves them against the profile.
- BPMN: canvas fill by level (a Minor fill for a changed element; added/removed keep their direction
  colour), properties-panel groups by level, the changes table's Level column with reasons and before →
  after, per-level counters, "Hide minor changes (N)" (remembered per viewer in `localStorage`) and
  "Flagged first"; ⚠ badges with a hover and focus tooltip; the toolbar ⚠ counter that steps through the
  flagged findings, switching side and opening the collapsed subprocess. Edit mode paints the opened
  side's review by level (Minor marker; the coloured download writes it, a hidden change is not coloured,
  the clean download carries no colour).
- DMN: cells by level, ⚠ markers on the flagged rule, column, hit-policy cell or decision name (from
  step 5, shipped early), the ⚠ counter with reveal.
- Notices in both differs: "No changes detected in the compared process|decision", "Only the drawing
  differs", "Only minor changes (N)", "N changes hidden by your settings · Show all", and "Change review
  unavailable" when the analyzer throws (the diff then renders at Normal, as before).
- Every scheme got a Minor category and Warning / Critical flag colours, under the contrast and
  colour-blindness tests.

Decisions:
- The open questions: Hidden applies only to surviving elements — an added/removed element always shows
  in its direction colour and Hide minor never hides it; the notice counts distinct changed elements,
  the table counters count the visible rows of the plane on screen, and an element with minor and normal
  changes counts once, as normal; a panel group with mixed levels paints at its highest level; the level
  names and default levels stay as listed; differing profiles are mitigated by the hidden notice only.
  The profile UI will be an extension options page (step 4).
- The profile reaches the differ only as `DifferParams.reviewProfile` (overrides only, copied into nested
  and edit tabs); nothing produces it yet, so every diff uses the defaults until step 4.
- The ⚠ counter counts findings, not elements: an element with two flagged findings is visited twice,
  in the table's flagged order.
- Hide minor and Show all re-import the side on screen (the import is what clears the colouring);
  re-shows are queued, the zoom, the drill-down and a single selection survive, a multi-selection does not.
- The changes of the DMN file's other decisions get no finding, ⚠ or count; they are only logged
  ([FEAT-0045]).
- Comments and processing instructions are insignificant to the comparator (a comment-only difference is
  no change); CDATA counts as text.
- Colours: Minor fill / stroke — Default `#b4b4d1` / `#666688`, Blue / Orange `#acac9e` / `#8c6874`,
  High contrast `#acacbc` / `#585880`; flags in every scheme — warning `#ffcc00` / `#8a6d00`, critical
  `#ff7070` / `#a01010`. Accepted: Blue / Orange's minor stroke stays at 45 (not 50) from the added and
  removed strokes under colour-blindness simulation (47.1 / 47.2; no stroke that also holds the other
  checks reaches 50), and the amber search outline on Blue / Orange "removed" stays as it is.
- Older specs that assert the Changed colour of a rename pass a `labels → normal` profile; the
  colour-scheme specs keep a default-profile Minor test in every scheme.

Fixed along the way (separate `fix:` commits): a changed group label, a changed delegate class painting
Implementation, a changed signal on the events that use it, an omitted DMN hit policy read as UNIQUE,
a renamed input/output parameter painting Inputs/Outputs.

Known limits:
- Edit mode shows no notices, ⚠ counter or ⚠ badges — a departure from requirement 10's exclusion list,
  deferred together with "flags inside the editor".
- A pool-less process's own finding counts and navigates but has no badge (no shape to carry it).
- A DMN ⚠ marker sits inside a dmn-js cell, so its glyph is part of the cell's text, and its tooltip may
  be clipped by the table.
- `ReviewFindings#onChange` is not wired to the display: there is no background analyzer yet.

Remaining: step 3 (the handler badge as a background analyzer, its "unavailable" status); step 4 (profile
storage, the options page, export/import, every entry point sending the profile); step 5 (the remaining
rules, the reasons line in the properties panel — requirement 7, **Wrong flag?** — requirement 17).
Carried into step 5: a send task is not treated as a message site, an omitted COLLECT aggregation is not
defaulted, and the symmetric near-miss tests (an `escalationRef` removed, an `errorRef` added, UNIQUE →
FIRST with a reorder).

Not checked: the live check on the demo projects (planned at the end of all steps); a Camunda 7 → 8
migration has no level or flag spec of its own (only the existing migration spec stays green); the DMN
tooltip inside a cell. `npm test` 2245 passed; the full `npm run test:e2e` 407 passed, none flaky or
skipped.
