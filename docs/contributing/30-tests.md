### Tests

```bash
npm run ci              # lint, typecheck, every check:* script (npm run checks), then only the affected Vitest projects
npm test                # every Vitest project (what main runs after a merge)
npm run affected        # print which sections and projects your change touches (git diff against origin/main)
npx playwright install chromium   # once, to run the e2e tests; no script installs browsers for you (add firefox webkit for PRDASH_E2E_BROWSERS=all)
npm run e2e             # every Playwright project, against the built web shell served by the local service (Chromium; PRDASH_E2E_BROWSERS=all adds Firefox and WebKit)
npm run e2e:affected    # only the affected Playwright projects (3 minutes; what a pull request runs in CI)
npm run test:stories:affected   # only the stories of the affected sections (what a pull request runs in CI)
npm run perf           # the timing budgets (cold start, memory, queue render); slow, not part of ci. See docs/architecture/quality-attributes.md
npm run test:stories     # every Storybook story as a test in a browser (renders, runs its play function, axe), light and dark; part of npm run ci
```
