# Testing t3nfold

- Keep the suite small. Before adding a test, identify the real failure it would catch and check whether an existing case already catches it. Extend that case when possible. A change can need verification without needing another permanent test.
- Assert observable behavior. Skip tautologies, tests of fixture values, implementation details, cosmetic wording and redundant permutations.
- Treat test time as part of coding time. Run the affected files during iteration. Measure slow cases and remove unnecessary waits, repeated setup and process launches. Keep expensive integration checks separate and run them when the affected boundary changes.
- Run `npm test` for fast checks, `npm run build` for type checking and bundling, and `npm run test:beads` for real tracker claims. See README.md for browser and voice checks.
