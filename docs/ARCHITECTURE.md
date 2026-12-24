# Architecture

Dependency direction (matches the layers in [`DESIGN.md`](./DESIGN.md)):

```text
cli.js                    # entry point only
└── orchestration         # extractRun, runRun, solveRun, assignRun, probe
    └── drivers           # h5pDriver, assignDriver, browser, capture, gradebook
        └── domain        # activity, answer, assign, assignFiles, choice, config,
                          # deepseek, errors, extract, fillPlan, gemini, grid,
                          # h5p, report, review
```

Rules enforced by `test/architecture.test.js` (runs in `npm test` and pre-commit):

- Only `browser.js` imports `playwright`.
- Domain modules never import browser, driver, orchestration, or `cli.js` modules.
- Driver modules never import orchestration or `cli.js` modules.
- `cli.js` is entry-only; no module imports it.

If a change needs to cross a boundary, move the logic to the correct layer first. Changing a rule means updating both this document and `test/architecture.test.js` in the same change.
