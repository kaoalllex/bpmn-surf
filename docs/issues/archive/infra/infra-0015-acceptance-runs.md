---
id: INFRA-0015
title: Acceptance runs on the live sandboxes, by agents, with a video
priority: medium
status: done
---

## Statement

Unit and Layer-2 tests run the differ offline; the live scripts check the buttons and the
navigation. Nothing walks a change the way a reviewer meets it — the MR or PR page, the differ,
the settings — on both platforms, with pictures someone other than its author judges. Add that
step before a PR of a user-visible change:

1. the author writes the scenarios (happy path and corner cases), the expected results quoted
   from the task before any run, and prepares the material on both sandboxes;
2. a tester session walks them with a captioned screenshot per step and gives no verdict;
3. a fresh judge session, preferably another model, checks the screenshots against the
   expected results and lists the defects;
4. the author fixes them, the changed steps are shot and judged again;
5. once clean, the happy path is recorded as an mp4 for the human.

Claude Code and Codex must both be able to play any of these roles, from one harness.

## Context

- Modelled on the `acceptance-scenarios` / `acceptance-videos` skills of another project of the
  same owner, adapted to the live harness (`test/e2e/live/`).
- The pilot is [FEAT-0040] (review findings): its two review rounds touched the handler scan,
  the DMN pairing, the settings writes and the painters, on GitLab and GitHub.
- Artifacts live outside the repository: `~/src/my/bpmn-surf-acceptance/<task>/`.

## Work log

<!-- Each AI session on the task — a separate entry by the template below.
     Add new entries on top (freshest first). -->

### 2026-12-15 · claude-opus-5-5 · branch `feature/feat-0040-review-findings` (pilot done)

The FEAT-0040 pilot ran end to end: the tester's S1 run and its verdict (no defect, two steps with
partial evidence), the full run of S1–S11 (run by the author's session at the human's decision; the
verdict stayed with a fresh judge of another model: 50 of 51 steps, no defect), one defect found when a
partial step's tooltip was opened and fixed with a Layer-2 test, and the happy path's video. The kit
gained a ring per framed target, the scenario's step number in captions and the log, and a caption that
moves off a framed target. The skills took what the run taught: open on-demand text and log it, log what
runs past the viewport whole, turn on what a step shows disappearing, reproduce the live layout in the
fix's test, join a video's spans across tabs.

### 2026-12-15 · claude-opus-5-5 · `d62bb03` (branch `feature/feat-0040-review-findings`)

The FEAT-0040 pilot, author's part: eleven scenarios (the happy path on GitLab C7, its GitHub C8
twin, the legacy diffs UI, the notices, the corner cases of the second review, the handler-scan
statuses, edit mode, the profile's reach and its settings file), approved by the human; their
material on both sandboxes (branches `accept/feat-0040-*`, corner cases on a base branch the MRs
target, so the sandbox's own files stay untouched), checked offline through the real comparator and
analyzer before publishing; one run script, dry-run end to end in 3.5 minutes. What the dry run
taught went into the skill ("Technique"): `page.route` with the extension loaded blanks the differ
tab, so a platform answer is stubbed by wrapping `fetch` in the differ tab; `FAST=1` needs polling
waits; GitHub's file header needs a real `click()`. Three must-sees were reworded before any real
run, each against the code's history or the review's own words (the changes table never listed
associations; the four added elements of a re-keyed DMN table; a live edit is visible only on an
element that is not already painted as changed).

Remains: the tester's run and the judge's verdict on S1, then on all scenarios; fixes; the video;
the skills corrected once more.

### 2026-12-15 · claude-opus-5-5 · branch `feature/feat-0040-review-findings`

- One harness for both agents: `AGENTS.md` holds the instructions and `CLAUDE.md` imports it;
  `.agents/skills` is a symlink to `.claude/skills` (Codex scans `.agents/skills` and follows
  symlinks); `.codex/hooks.json` runs the same `guard-master` and `guard-libs` hooks (Codex
  passes the shell command at `tool_input.command` and blocks on exit 2, as Claude Code does);
  commands and subagents stay Markdown that Codex follows as instructions ("Agent harness" in
  AGENTS.md). `test/structure/agent-harness.test.js` keeps the wiring in step.
- `test/e2e/live/scenario-kit.mjs`: the step screenshot with caption, frame (refused off
  screen) and run log; the pointer, the options page, the mp4 conversion. `record-demo.mjs`
  takes its pointer and frame from it.
- The skills `acceptance-scenarios` and `acceptance-videos`, v0.

Remains: the FEAT-0040 pilot run, then the skills corrected by what it taught. Not checked: the
Codex side live (the project hooks need a one-time trust through `/hooks`).
