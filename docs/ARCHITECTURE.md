# Architecture

Dependency direction (matches the layers in [`DESIGN.md`](./DESIGN.md)):

```text
cli.js                    # entry point only
└── orchestration         # extractRun, runRun, solveRun, assignRun, probe, dashboardServer
    └── drivers           # h5pDriver, assignDriver, browser, capture, gradebook, courseDiscovery
        └── domain        # activity, activityLog, answer, assign, assignFiles, choice, config,
                          # dashboardModel, deepseek, errors, extract, fillPlan, gemini, grid,
                          # h5p, report, review
```

Rules enforced by `test/architecture.test.js` (runs in `npm test` and pre-commit):

- Only `browser.js` imports `playwright`.
- Domain modules never import browser, driver, orchestration, or `cli.js` modules.
- Driver modules never import orchestration or `cli.js` modules.
- `cli.js` is entry-only; no module imports it.
- Every `src/*.js` module must be assigned to a declared layer (enforced by `test/architecture.test.js`).

If a change needs to cross a boundary, move the logic to the correct layer first. Changing a rule means updating both this document and `test/architecture.test.js` in the same change.
