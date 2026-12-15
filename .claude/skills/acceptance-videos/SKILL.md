---
name: acceptance-videos
description: Use when the human asks for a screen recording of accepted scenarios (usually the happy path) or to re-record one after fixes — an mp4 per scenario in ~/src/my/bpmn-surf-acceptance/<task>/scenario-videos/, driven through the real extension on the live sandboxes. Not for the README GIFs and store screenshots (record-demo.mjs).
---

# Acceptance videos

One mp4 per scenario of [acceptance-scenarios](../acceptance-scenarios/SKILL.md), for a human
who wants to see how it works. Record only scenarios that passed the verdict.

Files: `<task>/.work/rec-sN.mjs`, the raw webm in `<task>/.work/raw/`, the mp4 in
`<task>/scenario-videos/SN-slug.mp4`, check frames in `<task>/.work/frames/`. Never in the
repository. Helpers: `test/e2e/live/scenario-kit.mjs` (`cursor`, `click`, `glideTo`,
`caption`, `frame`, `pause`, `toMp4`) over `launchWithExtension({ recordVideo })` from
`test/e2e/live/support.mjs`.

## Preflight

- The material of the scenario still exists (branch, MR / PR open) and the scenario's run
  script is newer than `scenarios.md`; an older one is from a previous version: rewrite it.
- The signed-in profile works (`capture-login.mjs`, `--github`).
- Anything not seen live yet (a tooltip, a notice that arrives late) gets a probe of one or two
  steps first, not a discovery in a full take.

## Dry run first

`FAST=1 node rec-sN.mjs`: no pauses, no video, a minute. Record only once it passes: a take
costs minutes, a failure at its end costs all of them.

## Rules

- The reviewer acts through the UI as a person does: the MR or PR page, the file button, the
  differ tab, the options page. No state set behind the scenes except what § Shortcuts names;
  list those when handing over.
- One browser context, `recordVideo` on it. The differ opens a new tab, and every tab records
  its own video: record the scenario from the tab it lives in, or cut and join the on-screen
  spans as `record-demo.mjs#finishClip` does — `onScreen(tab)` at every change of tab (null while
  a tab loads), each span cut from its tab's webm, the parts joined, then one `setpts` for the
  speed (a worked example, local like every run script: `~/src/my/bpmn-surf-acceptance/feat-0040/.work/rec-s1.mjs`).
- The first screen shows what the story starts from: scroll the MR page to the file's diff
  button before the first caption.
- A native `<select>` list does not render in a recording: glide to the select, `selectOption`,
  and caption the choice.
- Pace: hold every result long enough to read (1.5–3 s); the mp4 plays 1.3× faster
  (`toMp4(page, mp4, 1.3)`), so waits and caption times are recording time.
- Pointer always visible (`cursor()` after every navigation); it glides to the target and a
  ring shows the click. No click only to move focus away.
- Caption at the top, at least 3.2 s (85 ms per character); at the bottom only when it would
  hide what the step is about.
- Tooltips: hover and hold ~3 s on the ⚠ badges and the reasons whose text matters.

## Before handing over

6–8 frames per video (`ffmpeg -ss <t> -i <mp4> -frames:v 1 .work/frames/<n>.png`): the
first screen, a caption, the cursor on a click, each tooltip, the final state. Look at them.
Say what was off screen, what was a shortcut and what was not checked.

## Common mistakes

| Mistake | Instead |
|---|---|
| A take without a dry run | `FAST=1` until it passes |
| The video of the MR tab while the story is in the differ tab | Record the tab on screen, or join spans |
| A native `title` tooltip expected in the video | It does not render in a recording: show the custom tooltip, or caption it |
| A Playwright selector (`:has-text`) inside `page.evaluate` | Playwright locators |
