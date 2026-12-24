# Cloudcampus Helper

A local browser-automation helper for Moodle/H5P coursework. It reuses a manually authenticated browser session to read a course, extract H5P questions and lesson context, generate answers, fill the real H5P UI, and optionally submit. It also detects and submits `mod/assign` assignments, and exposes a local dashboard for progress and guarded actions.

The repository contains source, tests, and documentation only. Login state, course data, screenshots, and API keys are never committed. The tool does not spoof fingerprints, evade bot detection, or bypass CAPTCHAs; execution is serial, paced, and resumable.

> Confirm that your course or institution allows this kind of automation before using it. You are responsible for how you use it. This project is a personal study aid and does not guarantee grades or completion status.

## Status

- 87 deterministic tests pass with `npm test`.
- H5P `extract` / `solve` / `run` (dry-run and submit) and `mod/assign` dry-run / submit have been exercised against a live Moodle course.
- The dashboard has been verified locally for course discovery, overview data (run manifests + gradebook), guided jobs, and the live activity feed.
- Pending manual checks: triggering real submit actions from the dashboard, `assign --verify` on a second course, and a final live regression after the latest UI changes.
- Moodle-native quizzes are not supported yet; unsupported H5P libraries are reported in the extraction output and run report.

## Features

- Reuse one manual Okta/MFA login, then enter the course automatically.
- Extract weekly H5P activities, questions, and lesson context.
- Use answer keys when present (no model call); otherwise answer with DeepSeek and independently review with Gemini.
- Fill the real H5P UI, check answers, finish, and submit reports.
- Read the gradebook to find unsubmitted Moodle assignments (`mod/assign`) and submit online text, generated files, or both.
- Save before/after screenshots and Markdown reports for each activity.
- Resume after session expiry: re-login, then rerun with `--all --only-incomplete`.
- Run a local dashboard with course selection, per-task progress, live activity, and guided CLI actions behind confirmation dialogs.
- Keep multiple courses isolated with `--course <id>` and `--semester <name>`.

## Requirements

- Node.js 20+ (developed on Node 26)
- Playwright Chromium (`npm install` prepares it)
- Optional: DeepSeek API key (for questions without an answer key)
- Optional: Gemini API key (independent review, essay drafting)
- Optional for assignment files: LibreOffice (`docx`) and `rsvg-convert` (`png`)
- WSL2 + WSLg works headless without a display; headed mode uses Wayland

## Install

```bash
git clone https://github.com/Korotomx/cloudcampus-helper.git
cd cloudcampus-helper
npm install
cp config.example.json config.json
cp .env.example .env      # fill DEEPSEEK_API_KEY / GEMINI_API_KEY as needed
```

Edit `config.json`:

| Field | Purpose |
|---|---|
| `baseUrl` | Moodle site root URL |
| `courseId` | Course id, the number after `course/view.php?id=` |
| `semester` | Data directory name, e.g. `2026-autumn` |
| `runsDir` | Screenshot and report output directory; defaults to `runs`, may be absolute |
| `activityDelayMs` | Delay between activities, default 5000 |
| `activityRetries` | Retry count per activity, default 2 |
| `assignmentDelayMs` | Delay between assignment submissions, default 12000 |
| `geminiModel` | Review model, default `gemini-3.5-flash-lite` |
| `headless` | Run the browser headless by default |

`config.json`, `.env`, `profile/`, `data/`, and the runs output directory are gitignored.

## Login

```bash
npm run login
```

The browser opens on the course page. Complete the Okta login (including MFA) manually. Once the course page is detected, the script saves `profile/storage-state.json` and exits. Later `extract`, `solve`, `run`, `grade`, `assign`, and dashboard actions reuse that session.

If the session expires, rerun `npm run login` and continue with `run --all --only-incomplete`.

## Commands

| Command | Purpose |
|---|---|
| `npm run smoke` | Log in, inspect course structure and the first H5P activity without submitting |
| `npm run probe` | Same as smoke; add `--activity <index\|url>` to select a specific activity |
| `npm run extract -- --all` | Extract every H5P activity into `data/<semester>/<section>/` |
| `npm run extract -- --section 5` | Extract one section |
| `npm run solve -- --all` | Generate answers offline; answer keys avoid model calls |
| `npm run solve -- --section 5` | Solve one section |
| `npm run run -- --all --only-incomplete` | Whole-course dry run: fill and screenshot without submitting |
| `npm run run -- --section 5` | Dry run for one section |
| `npm run run -- --all --only-incomplete --submit` | Submit all incomplete H5P activities |
| `npm run run -- --section 5 --activity 668195 --submit` | Submit a single activity |
| `npm run run -- --all --only-incomplete --include-empty --submit` | Also open and submit H5P activities without questions (e.g. InteractiveBook) |
| `npm run grade` | Read the gradebook and list grading gaps for assignments and H5P |
| `npm run grade -- --json` | Same as above, JSON output: `total`, `assignmentGaps`, `h5pGaps` |
| `npm run assign` | Assignment dry run: fill/upload, screenshot, do not save |
| `npm run assign -- --verify` | Only check submission status for each assignment; do not fill or submit |
| `npm run assign -- --submit --accept-statement` | Submit all unsubmitted assignments and accept the submission statement |
| `npm run assign:submit -- --accept-statement` | Same as above via package script |
| `npm run assign -- --id 666033 --submit --accept-statement` | Submit one assignment |
| `npm run dashboard` | Start the local dashboard (default `http://127.0.0.1:4173`, `--port` to change) |

Common flags: `--course <id>`, `--semester <name>`, `--headless`, `--force` (redo completed/submitted items), `--activity <index|url|id>`, `--id <cmid[,cmid]>`, `--include-empty`, `--accept-statement`, `--json`, `--port <port>`.

### Multiple courses

Use `--course <id>` to target another course and `--semester <name>` to give it its own data directory. For example:

```bash
npm run extract -- --all --course 12821 --semester 2026-autumn-12821
npm run solve -- --all --course 12821 --semester 2026-autumn-12821
npm run run -- --all --only-incomplete --course 12821 --semester 2026-autumn-12821
```

`extract`, `solve`, `run`, and `assign` write `data/<semester>/course.json` with the `courseId`; the dashboard uses this mapping to switch the local overview for each course. Each semester has separate `data/<semester>/` and `<runsDir>/<semester>/` directories.

Assignment answers are read from `data/<semester>/assignments/answers.json` first, falling back to the legacy `data/assignments/answers.json`.

## Dashboard

```bash
npm run dashboard                 # http://127.0.0.1:4173
npm run dashboard -- --port 5000
```

The dashboard binds to `127.0.0.1` only. It reads local data and can start the existing CLI commands as background jobs. It has no authentication, so do not expose the port to untrusted networks. UI copy is currently Chinese.

- **Course selector**: reads enrolled courses from Moodle while the session is valid. If the session has expired, it detects the login page, falls back to the local course, and prompts you to log in.
- **Overview and tasks**: merges `<runsDir>/<semester>/` run manifests with the gradebook. H5P activities are marked completed when a grade exists even without a local run; assignments distinguish `graded` from `submitted` ("submitted, waiting for grading"). Each task shows a progress bar and status badge; the header shows total/completed/pending/failed counts.
- **Guided actions**: buttons wrap the full flow: login, extract, solve, H5P dry run, H5P submit, and assignment check / dry run / submit. Each action runs the existing CLI as a child process; only one job runs at a time, output streams into the activity feed, and the running job can be cancelled.
- **Submit protection**: submit actions require a confirmation modal with an explicit checkbox. Assignment submission additionally requires accepting the submission statement (`--accept-statement` is passed only after both confirmations).
- **Live activity**: the right panel tails `<runsDir>/<semester>/activity.jsonl` over SSE and shows script output, model calls, and task results. It supports filters for all / jobs / models / tasks.
- **Courses without local data**: the overview shows a hint. Starting extraction for such a course uses the isolated semester `<current-semester>-<courseId>`.

## Recommended workflow

1. **New term or new course**: update `baseUrl`, `courseId`, and `semester` in `config.json`.
2. **Log in once**: `npm run login`, or use the dashboard login button.
3. **Extract and answer**: `npm run extract -- --all`, then `npm run solve -- --all`.
4. **Preview first**: `npm run run -- --all --only-incomplete` (dry run).
5. **Inspect screenshots**: `<runsDir>/<semester>/<section>/<activityId>/before.png` and `after.png`.
6. **Submit after confirmation**: `npm run run -- --all --only-incomplete --submit`, or use the dashboard with its confirmation dialog.
7. **Assignments**: `npm run grade` to see gaps, `npm run assign` to preview, then `npm run assign -- --submit --accept-statement` (or the dashboard buttons).
8. **End of term catch-up**: repeat steps 4–7. Completed and locally submitted activities are skipped unless `--force` is passed.

## Output locations

The default output lives inside the repository. Point `runsDir` at another disk to keep screenshots and reports off the project drive:

```json
{ "runsDir": "/mnt/d/cloudcampus-helper/runs" }
```

```text
data/<semester>/<section>/
  questions.json             questions, blanks/options, word bank, answer-key presence
  context.md                 lesson text, vocabulary, activity text
  answers.json               answers + source + confidence + validation state
data/<semester>/course.json  courseId -> semester mapping written by extract/solve/run/assign
data/answer-cache.json       cross-week answer cache
data/<semester>/assignments/answers.json   per-semester assignment content
data/assignments/answers.json              legacy assignment content (fallback)

<runsDir>/<semester>/<section>/
  <activityId>/before.png, after.png
  run-<timestamp>.json       run manifest
  report-<timestamp>.md      per-section report
<runsDir>/<semester>/course-report-<timestamp>.md   whole-course report
<runsDir>/<semester>/assignments/
  assign-run-<timestamp>.json   assignment manifest (gradebook + results)
  report-<timestamp>.md         assignment report
  <cmid>/                       assignment screenshots
  files/<cmid>/                 generated docx/png files
<runsDir>/<semester>/activity.jsonl   live activity event log
profile/storage-state.json             login state (gitignored)
fixtures/                              probe snapshots (gitignored, safe to delete)
```

Reports include completed/skipped/incomplete/failed counts, Check/Finish scores, answer sources (answer key / primary model / cache), flagged questions, low-confidence short answers, and duration. Token usage is not recorded per call yet; the report counts call sources instead.

## Assignments (`mod/assign`)

`mod/assign` items are usually the other gap beside H5P activities. Workflow:

```bash
npm run grade                              # check which assignments still show "-"
npm run assign                             # dry run: fill/upload and screenshot; do not save
npm run assign -- --submit --accept-statement   # submit all unsubmitted assignments
npm run assign -- --verify                 # only read submission status
```

Assignment content lives in `data/<semester>/assignments/answers.json`, keyed by course module id:

```json
{
  "666033": {
    "title": "Reflection (p. 27)",
    "text": "Online text or the file content.",
    "file": { "type": "docx", "name": "response.docx" }
  }
}
```

- `text`: online text content; also used as the body of a generated file.
- `file.type`: `docx` or `png`; `layout` may be `mindmap`, `poster`, or `edited-work`.
- `docx` files are generated with local LibreOffice; `png` files with `rsvg-convert`. Both must be installed.
- If an assignment offers both online text and file upload, both are filled/uploaded.
- Moodle's `submissionstatement` ("this is my original work") is never checked silently. Pass `--accept-statement` explicitly, or confirm it in the dry-run output first.

## Answer policy

- H5P content JSON with an answer key: use the key directly; no model call and no review.
- Keyless objective questions: DeepSeek primary answer + independent Gemini review. On disagreement, DeepSeek re-answers with the review as input; persistent disagreement is submitted and flagged red.
- Short answers and essays: one primary answer, always marked low-confidence.
- Gemini rate limit or quota failure: fall back to DeepSeek review and mark "no independent opinion" in the report.
- Word bank or format validation failure: re-ask once; persistent failure is flagged and submitted.

## Supported H5P types

- Blanks
- DragText
- SingleChoiceSet
- InteractiveBook (multiple chapters/sections, including Summary & Submit Report)
- QuestionSet (MultiChoice / TrueFalse, randomized order, jump to unanswered, Finish)
- SortParagraphs (reorder by content sequence)
- Flashcards (fill each card + Check)
- FindTheWords (read the grid from the H5P instance and drag-select words)
- Essay (Gemini when there is no answer key, marked low-confidence)

Unsupported or unverified libraries are recorded under `unsupported` in `questions.json` and reflected in the run report. A Moodle-native quiz path is scaffolded but not yet verified.

## Runtime and cost

- About 8–15 seconds per H5P activity; 40+ activities take roughly 10–20 minutes plus configured delays.
- Courses with answer keys: 0 model calls and 0 token cost.
- Keyless courses: DeepSeek calls based on question volume; Gemini free-tier review. Reports count call sources.

## Architecture and maintenance

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/DESIGN.md`](docs/DESIGN.md).

```text
cli.js                    # entry point only
└── orchestration         # extractRun, runRun, solveRun, assignRun, probe, dashboardServer
    └── drivers           # h5pDriver, assignDriver, browser, capture, gradebook, courseDiscovery
        └── domain        # activity, activityLog, answer, assign, assignFiles, choice, config,
                          # dashboardModel, deepseek, errors, extract, fillPlan, gemini, grid,
                          # h5p, report, review
```

- Only `browser.js` imports `playwright`.
- Domain modules never import browser, driver, orchestration, or `cli.js` modules; drivers never import orchestration or `cli.js`; nothing imports `cli.js`.
- `test/architecture.test.js` enforces these boundaries and requires every module to be classified in a layer.
- Run `npm test` before committing (87 tests, no login/network/paid model calls).
- GitHub Actions runs `npm test` on pushes to `main` and on pull requests (Node 22).
- After a site change, run `npm run smoke` and inspect probe artifacts and selectors. Selectors live in `src/h5pDriver.js`; site, course, semester, and delays live in `config.json`.
- If a fix fails twice, stop and inspect the logs instead of trying more variations.
- `AGENT_QUEUE.md` records AFK task rules, QA checklists, and the feedback triage workflow.

## Security and privacy

- `profile/storage-state.json` is a live session cookie equivalent to a password; never commit or share it.
- `data/` contains course text and answers; screenshots under `runsDir` may contain course content. Neither is tracked.
- API keys are read only from `.env` or local secret files and are never logged.
- Only question text and lesson context without answer keys are sent to model APIs. Review requests contain only the question, constraints, and the two candidate answers.
- No telemetry, analytics, or background uploads.

## Boundaries

- No fingerprint spoofing, bot-detection evasion, or CAPTCHA bypass.
- No automatic Okta login (MFA requires a manual step).
- No guarantee of full marks; for activities Moodle does not track, screenshots and H5P's own score are the evidence.
- Moodle-native quizzes are not yet verified end to end.
- Single-account and local-only; the dashboard is unauthenticated and restricted to localhost.

## License

MIT
