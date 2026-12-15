# Live harness

Scripts that drive the **real extension in a real browser**, against the live test
sandbox (`gitlab.com/kao.alllex/bpmn-surf-test`) — or, with `BPMN_SURF_PROJECT`, another
project (see [The demo project](#the-demo-project)). They exist because the bugs that
keep recurring — the diff button appearing for the wrong file, blinking, or not at
all — live in GitLab's markup and in timing, and neither survives being reasoned
about from a transcript.

They are **not tests**. `npm test` ignores them (they are not `*.test.js`) and so
does `playwright test` (not `*.spec.js`). Nothing here runs in CI: they talk to
gitlab.com, so they are as available as it is.

| Script | What it answers |
|--------|-----------------|
| `smoke.mjs [--only gitlab,branch,github] [--shots <dir>]` | The scripted part of the release smoke in one run: resolves MRs and PRs by kind from the public APIs, runs the `mr-button` cells with "Show one file at a time" on and then off (restoring it), the blob, decision-table and search scripts, and the `pr-button` cells signed in and anonymous; MR and PR cells share one browser per group. Retries a timed-out cell once and ends with a summary table, one row per cell (`OK`, `FAIL n`, `ERROR`, `SKIP` when no MR/PR of that kind exists) |
| `mr-button.mjs <iid> [--legacy] [--parallel] [--commit <sha>] [--file <path>] [--walk] [--scroll] [--click] [--shots <dir>]` | Does every rendered diagram block carry exactly one button, for its own file, with the right label, and none on other files? No churn while idle. `--legacy` = the legacy diffs UI (what self-managed serves), `--parallel` = side-by-side, `--commit` = one commit of the MR (`?commit_id=`), diffed against its parent, `--file` = open the MR on that file (`?file_path=` plus its anchor: in "Show one file at a time" mode, the file shown), `--walk` = click every file in the tree and check that no button is visible while rapid diffs greys out the previous file, `--scroll` = wheel through all-files mode, `--click` = the differ tab opens and prints both side labels (after Switch), `--shots` = header screenshots |
| `pr-button.mjs <number> [--range <sha>\|<a>..<b>] [--soft] [--width <px>] [--scroll] [--click] [--shots <dir>] [--project <url>]` | The GitHub twin of `mr-button.mjs`, on the GitHub sandbox (or `--project`, or a github.com `BPMN_SURF_PROJECT`): the same per-block contract and churn check, in the UI the profile gets — the new Files changed signed in, the classic one anonymous (`BPMN_SURF_ANONYMOUS=1`). Also: no button taller than 32 px or sticking out of its header, and, signed in, no `api.github.com/repos/…` request from opening the page to closing the differ (anonymous: counted). `--range` = a commit (`/changes/<sha>`, classic `/commits/<sha>`) or a range (`/changes/<a>..<b>`, classic `/files/<a>..<b>`), `--soft` = reach Files changed from the Conversation tab by GitHub's soft navigation, `--width` = viewport width (the one-line label at ~1150 px), `--click` = the differ opens and its head side names the PR's head branch, or the range's end commit (a stale payload names another) |
| `branch-button.mjs <ref> <path> [--shots <dir>]` | The blob-view split button: placement beside GitLab's button groups, the main button and the "Diff with local file…" menu both open the differ (the picked file shown as `Local · <name>`), Escape closes the menu |
| `badges.mjs [--mr <iid>] [--open <n>] [--shots <dir>] <ref> <path> <elementId>[:<badge>] …` | Where each navigation badge leads on the real code search: `handler`, `listener`, `correlation`, `dive-in`, `callers` (with `--open`, the caller it opens and the element it selects), and `-:feedback` (the 💬 new-issue form on github.com). `--shots` saves the fitted diagram and each selected element with its badges, for judging their look and crowding. Prints one line per badge, asserts nothing — the `live-check` catalog holds the expected answers. `--mr` opens the diagram from an MR, so changed handlers get their permanent badges. Runs on a GitHub blob view too (`BPMN_SURF_PROJECT=https://github.com/…`) |
| `dmn-layout.mjs [--mr <iid>] [--shots <dir>] <ref> <path>` | Does a decision table keep the window's width at every zoom? In 1200×700 and 1500×1000 it walks fitted → four Zoom in → eight Zoom out → Show full, prints zoom, table width and scroll state per step, and fails when the table stops spanning the window, anything scrolls sideways, the rows run past the window, or Show full leaves rows to scroll above the minimum zoom. The live twin of `dmn-zoom.spec.js` |
| `capture-markup.mjs [--github] <iid\|number> <blob path> [<outDir>]` | Captures GitLab's own markup of the MR file blocks (rapid and legacy) and of a blob header into `test/fixtures/gitlab/`, without the extension, for the unit tests that place the buttons on it (`docs/testing.md`). `--github`: the GitHub sandbox PR's Files changed in the new UI (signed in) and the classic one (anonymous), and the blob header at the PR's head branch, into `test/fixtures/github/` |
| `file-selection.mjs [iid]` | What GitLab does to the URL when a file is picked — the measurement behind [REFAC-0016] |
| `search-page.mjs [--shots <dir>]` | Does GitLab still serve the "search in the repository" fallback URL that `GitLabPlatformClient#searchPageUrl` builds — 200, scoped to the project, honouring a ref with a slash? Picks its sample file from the sandbox at run time |
| `capture-login.mjs [--github]` | One-time sign-in, so the others run as you instead of anonymously. `--github` signs in to github.com instead of GitLab |
| `diff-mode.mjs [on\|off]` | Reads, and on request sets, the account's "Show one file at a time" preference |
| `record-demo.mjs <iid> <outDir> [--clip <name>,…] [--no-shots] [--no-video]` | Records the README GIFs (one per clip: `hero`, `buttons`, `details`, `subprocess`, `code`, `diagrams`, `search`, `edit`, `local`) and the five store screenshots from the demo project's showcase MR (the buttons shot pairs its GitHub copy's PR #1 with it). Each clip is a paced tour with a visible pointer. Every tab records its own video, and ffmpeg (must be on PATH) cuts out and joins the on-screen spans. `--clip` re-records only the named clips (`local` reads the `edit` clip's download). Needs the signed-in profile and "Show one file at a time" on. GitLab's layout cookies are switched for the run and restored. When a clip breaks, every open tab is saved as `failed-<clip>-<n>.png`. `--no-video` walks the same tours without recording (no GIF, no ffmpeg): the check before a re-recording; the release smoke walks the badge rows instead |
| `firefox-smoke.mjs [--only gitlab,github] [--headed] [--shots <dir>]` | The Firefox build (`scripts/firefox-manifest.js`, gitlab.com and github.com baked into `host_permissions`) in a real Firefox, driven over WebDriver BiDi (Playwright cannot load a Firefox extension), signed out on the frozen demo project: the three file buttons on MR !1 and PR #1, the BPMN and DMN differs, dive-in, the edit tab and the blob button. Needs a local Firefox (`BPMN_SURF_FIREFOX=<binary>` if not in /Applications). Exit 3 = gitlab.com or github.com served its rate-limit page to the anonymous run: re-run later, not a finding |
| `scenario-kit.mjs` | Not a script: the helpers of the acceptance runs and their recordings (the `acceptance-scenarios` and `acceptance-videos` skills) — `createRun({ out, scenario }).step(page, …)` (a small caption top left, under a toolbar row — bottom left when it would cover a target —, an orange frame on each of the step's targets — refused when one is off screen — the scenario's step number in the caption and the log when `step` is given, one screenshot and a line in `run-log.md`), `cursor`, `glideTo`, `click`, `caption`, `frame`, `extensionPage` (the options page of the staged extension), `toMp4`. `FAST=1` drops every pause, for the dry run. `record-demo.mjs` takes its pointer and frame from here |
| `popup-screens.mjs [dir]` | Renders every popup screen, reports height and overflow, saves screenshots; then re-renders the site warnings (no site, the gitlab.com notice, gitlab.com + github.com) and prints `warning-visible=` per warning. Needs no network |

## Environment

| Variable | Effect |
|----------|--------|
| `BPMN_SURF_PROJECT=<project URL>` | The project every script opens instead of the sandbox |
| `BPMN_SURF_FIREFOX=<binary>` | The Firefox `firefox-smoke.mjs` starts (default: `/Applications/Firefox.app`) |
| `BPMN_SURF_ANONYMOUS=1` | A throwaway profile instead of the signed-in one: what a visitor without a GitLab account sees. The signed-in profile is not touched (`launchWithExtension({ anonymous: true })` does the same for one browser) |

## The demo project

`https://gitlab.com/kao.alllex/bpmn-surf-demo` (project id `87197312`) is a **frozen
showcase**, not a test bed. Its links are published: the Chrome Web Store reviewer test
instructions, the README GIF and the store/README screenshots all point at it or were
recorded from it. The sandbox stays the mutable place for repros and new test material.
`https://github.com/kaoalllex/bpmn-surf-demo` is its GitHub copy (same files and history,
pull request #1 = merge request !1, a README worded for GitHub), linked from the README and
frozen the same way.

It holds a small Camunda 7 order service:
- `OrderMain.bpmn`: a collapsed subprocess, a call activity into `Payment.bpmn`, and a
  receive task waiting for `OrderPaid`;
- `Payment.bpmn`: a business rule task on `PaymentRisk.dmn` and a call activity into
  `ManualReview.bpmn`;
- `SubscriptionRenewal.bpmn`: a second caller of `Payment.bpmn`, so the dive-out menu lists
  two callers;
- Kotlin `@ExternalTaskSubscription` handlers and a Kafka listener correlating `OrderPaid`.

One merge request, **"Express checkout and stricter payment risk"** (branch
`feature/express-checkout`), stays open forever. It changes every diff kind the extension
shows:
- an added, a removed and a changed task, and a task whose type changed;
- a multi-line sequence-flow condition, where one line is added and one changed;
- a step inside the collapsed subprocess;
- property groups (inputs/outputs);
- handlers, one of them behind a dive-in (`Payment.bpmn` → `ChargeCustomerHandler.kt`);
- a DMN cell and rule.

**Allowed:** reading it, read-only live scripts (button checks, opening the differ), and
recording media.

**Forbidden:** merging or closing the showcase MR, new branches or MRs, bug repros (use the
sandbox), changing visibility or settings, deleting anything. Any content change happens
only on the owner's explicit request, through the API, and is followed by re-recording the
media (`record-demo.mjs`) and re-checking the reviewer instructions signed out
(`BPMN_SURF_ANONYMOUS=1`).

After a re-recording, copy the GIFs into `docs/media/` under the same names. The README's
`popup.png` is the Sites and annotations screens of the popup (as `popup-screens.mjs` renders
them, with github.com, gitlab.com and a self-managed host granted and the default
annotations), cropped to 380×560 and set side by side. The five 1280×800 screenshots are the
store's. Store assets, including the promo tile and its own small diagram, are kept with the
owner's store notes, not in this repository.

The project access token (Maintainer, scope `api`; its file is named in the owner's local notes of the `gitlab-test-project` skill) is
only for content changes the owner asked for.

Scripts and docs resolve the MR by its title at run time. Only published text (the root
README, the store reviewer instructions) carries its URL, and the iid in it is frozen with
the project. The project is public, so reading needs no token:

```bash
B=https://gitlab.com/api/v4/projects/87197312
IID=$(curl -s "$B/merge_requests?state=opened&in=title&search=Express%20checkout" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["iid"])')
export BPMN_SURF_PROJECT=https://gitlab.com/kao.alllex/bpmn-surf-demo
node test/e2e/live/mr-button.mjs $IID
```

The first file of the MR is a Kotlin handler, so in "Show one file at a time" mode
`mr-button.mjs` sees no diagram. Switch the mode off with `diff-mode.mjs off` for the run,
then set it back.

Signed out, these work: the diff, the blob view, the call-activity dive-in and a changed
handler's MR diff. Anything that needs the code search API, which gitlab.com answers only
for a signed-in user, does not. Signed out:
- an unchanged handler and the decision badge open GitLab's web search page;
- correlation shows "Could not pinpoint a correlation point.";
- the callers menu says "Couldn't check the calling diagrams."

## Signing in

The sandbox is public, so most of this works anonymously. One thing does not:
**"Show one file at a time"** is a per-user preference, and the two diff modes are
different enough that a bug in one says nothing about the other.

```
node test/e2e/live/capture-login.mjs
```

A browser window opens; sign in — **ticking "Remember me"**. Nothing to press
afterwards: it polls `/api/v4/user`, then reopens the closed profile to prove the
login survived, and fails loudly if it did not. Re-running it when the profile is
already signed in does nothing.

The tick matters because `_gitlab_session` is a session cookie: Chromium holds it
in memory and drops it on exit, so a profile logged in without "Remember me" is
signed out again by the next script. "Remember me" adds a persistent
`remember_user_token`, which is what survives.

The login stays in the browser profile at `~/.config/bpmn-surf-browser-profile`,
which every script here reuses, and **nothing is exported**. That is deliberate:
GitLab rotates its session cookie on use, so a saved `storageState` copy is dead
within minutes — the first version of this harness did exactly that and spent a
login on finding out.

Treat the profile as the account itself. It never goes near the repository;
`rm -rf` it to sign out, and the harness drops back to anonymous.

`node test/e2e/live/capture-login.mjs --github` does the same for github.com in the same
profile (the GitHub sandbox is checked signed in as well as anonymous). The sign-in page is `github.com/login`; the script polls the page's
`user-login` meta tag. GitHub's `user_session` is persistent, so there is no "Remember
me" to tick; the closed-profile check still runs.

"Continue with Google" cannot be completed through the script: Google refuses a browser
under automation ("This browser or app may not be secure"). Sign in by hand in the same
profile instead, with Playwright's Chromium binary and the mock keychain Playwright
itself uses (without `--use-mock-keychain` the cookies are encrypted with the macOS
keychain and the harness reads the profile as signed out), then quit that browser:

```
"$(node -e "console.log(require('@playwright/test').chromium.executablePath())")" \
  --use-mock-keychain --user-data-dir=$HOME/.config/bpmn-surf-browser-profile \
  https://github.com/login
```

A password sign-in works through the script as written (not verified).

Because it is one profile, **run one script at a time** — Chromium locks the
directory.

## Reading the output

The runners print `RESULT: OK` or the failing checks and exit non-zero on a
failure; every script ends with a `TIME: <script> <seconds> s` line. They wait on
conditions (the blocks rendered and every diagram block decorated, the differ drawn),
not fixed sleeps, so a check that fails waits out its timeout. `mr-button.mjs` also prints `button insertions/removals over 3s idle`,
which is 0 on a healthy run: anything else means the sync fights the page (the
self-feeding loop of [BUG-0036] showed up as exactly that).

The legacy diffs UI — what self-managed GitLab serves — is available on
gitlab.com too: append `?rapid_diffs_disabled=true` to an MR diffs URL (that is
what `--legacy` does). `?rapid_diffs=false` does *not* switch it.

File blocks are anchored by `sha1(path)` in both UIs (element ids). The
`GitLabPlatformClient#prFileDiffUrl` deep link is `diffs?file_path=<path>#<sha1(path)>`,
the same as GitLab's own file-tree links. With "Show one file at a time" on, rapid
diffs ignores a bare anchor, even on a fresh load, and picks the file only from
`file_path`.
