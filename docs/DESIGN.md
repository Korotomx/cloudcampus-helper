# Design

## Goal

Automate a recurring, completion-based Moodle/H5P workflow end to end:

1. Reuse one manually authenticated browser session.
2. Discover course sections, activities, questions, and per-lesson context.
3. Produce answers, preferring the H5P answer key and falling back to a model.
4. Fill the real H5P UI, optionally submit, and verify completion.
5. Capture before/after screenshots and a Markdown report.

## Layers

| Layer | Responsibility |
|---|---|
| Content | Browser session → normalized course, sections, activities, questions, context |
| Decision | Questions + context → answers, review verdicts, validation, confidence, rationale |
| Execution | Activity + answers → fill, submit, completion check, screenshots |
| Orchestration | Select activities, retry/skip policy, resume state, reports |

The layers are testable independently: parsing and decision logic do not need a browser, and filling does not need a model.

## Question model

A question has a stable id, activity reference, type, prompt, blanks/options, word bank, constraints, and an optional answer key. H5P content and Moodle quizzes are normalized into this shape so downstream logic does not branch on the platform.

## Answer policy

- **Answer key first.** When H5P exposes an answer key, use it directly; do not call a model or review it.
- **Primary + independent review.** Keyless objective questions get a primary model answer and an independent reviewer. The reviewer sees only the question, constraints, and the two candidate answers.
- **Reconcile once.** On disagreement, the primary model re-answers with the reviewer's answer as input. Persistent disagreement is submitted and flagged red.
- **Short answers and essays** get one primary answer and are always marked low-confidence.
- **Validation.** Answers are checked against word banks and format constraints. A failure triggers one re-ask; persistent failure is flagged and submitted.
- **Cache.** Repeated questions reuse a local answer cache.

## Completion policy

- Success means Moodle marks the activity complete, or the local H5P UI reports a submitted/checked state.
- Each activity is retried at most twice, then recorded as failed.
- Session expiry pauses the run; re-login and `--all --only-incomplete` resumes.
- Unsupported activity types are reported, not attempted.
- Screenshots are the proof for activities Moodle does not track.

## Non-goals

- No fingerprint spoofing, user-agent forgery, bot-detection evasion, CAPTCHA bypass, or automated Okta/MFA login.
- No guarantee of full marks; the goal is completion with visible uncertainty.
- No multi-account support or hosted service.

## Testing

- Unit tests cover normalization, answer policy, validation, review reconciliation, grid solving, fill planning, and report formatting.
- Browser-driving code is verified with a dry-run against the live course and a manual smoke probe after site changes.
- The default test suite is deterministic: no login, no network, no paid model calls.
