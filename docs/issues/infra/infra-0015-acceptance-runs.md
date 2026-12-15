---
id: INFRA-0015
title: Acceptance runs on the live sandboxes, by agents, with a video
priority: medium
status: in-progress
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
