# Testing t3nfold

- Keep the suite small. Before adding a test, identify the real failure it would catch and check whether an existing case already catches it. Extend that case when possible. A change can need verification without needing another permanent test.
- Assert observable behavior. Skip tautologies, tests of fixture values, implementation details, cosmetic wording and redundant permutations.
- Treat test time as part of coding time. Run the affected files during iteration. Measure slow cases and remove unnecessary waits, repeated setup and process launches. Keep expensive integration checks separate and run them when the affected boundary changes.
- Run `npm test` for fast checks, `npm run build` for type checking and bundling, and `npm run test:beads` for real tracker claims. See README.md for browser and voice checks.

# Deploying t3nfold

This project is in fast development mode. The owner authorizes merging checked changes to local main and deploying them to the live local service without asking again. After checks pass, merge to main and verify the live service. This project has no remote. On this Mac the shared Git post-merge and post-commit hooks run `scripts/deploy-main.sh` on main. They fast-forward the separate chief/runtime checkout, build it and restart only local.t3nfold.chief. Git can succeed even when a hook fails. Confirm that chief/runtime matches main and that http://127.0.0.1:4191/ responds. If deployment failed, resolve the error and rerun `sh scripts/deploy-main.sh` from the main checkout. Leave the phone tunnel running.
