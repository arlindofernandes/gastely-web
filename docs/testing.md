# Testing and coverage

Run the complete test suite once with:

```sh
npm test -- --watch=false
```

Run the same suite with coverage enabled using:

```sh
npm run test:coverage
```

The Angular unit-test builder uses the Vitest V8 coverage provider. It reports production TypeScript under `src/`, including files not exercised by tests. Test files (`*.spec.ts`) and TypeScript declaration files (`*.d.ts`) are excluded because they are not production behavior. Vitest's default exclusions also apply, including dependencies and generated artifacts. No coverage thresholds are enforced.

The terminal displays a per-file report. Open `coverage/gastely-web/index.html` for the HTML report; `coverage/gastely-web/coverage-final.json` and `coverage/gastely-web/coverage-summary.json` provide machine-readable data for later comparisons. The `coverage/` directory is ignored by Git.

Coverage shows which instrumented code ran, not whether assertions verified its behavior or whether concurrency and security cases are complete. It does not replace behavioral tests or integration tests against real services.
