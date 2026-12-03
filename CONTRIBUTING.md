# Contributing to `kong-api-client`

Thank you for contributing to `kong-api-client`.

## Setup

Requirements:

- **Node.js 22.12** or later to run tests and builds (**Node.js 22.13** or later to run `npm run lint` with ESLint 10)
- **Podman** or **Docker** (only needed for live tests and schema recording)

Install dependencies:

```bash
npm ci
```

## Checks and build

Run the full offline verification suite before committing:

```bash
npm run check
npm run build
```

`npm run check` runs:

1. `npm run typecheck` — `tsc --noEmit` over `src/`, `test/`, and config files
2. `npm run lint` — ESLint 10 (requires Node.js 22.13+; type-checked rules; `any`, floating promises, and misused promises are errors)
3. `npm run format:check` — Prettier check (`npm run format` formats files)
4. `npm run generate:check` — verifies committed generated files match `scripts/generate.mjs`
5. `npm test` — Vitest `unit` and `contract` projects with coverage thresholds

`npm run build` removes any previous `dist/` directory first, compiles `src/` into ESM JavaScript and `.d.ts` declarations, and omits source maps from the build output.

To verify the built npm tarball as an external consumer (packs the tarball, validates contents and manifest entrypoints, installs into an empty temporary project, and runs ESM + CommonJS runtime smoke tests and `skipLibCheck=false` type-checks across TypeScript 5.8, 6.0, and 7.0):

```bash
npm run test:package
```

To build and verify the documentation site locally:

```bash
npm run docs
npm run docs:check
```

## Live tests and the container engine

Live tests run against real Kong Gateway containers (Postgres + Kong + DB-less Kong + fake upstream) managed by `scripts/kong.sh`:

```bash
npm run test:live -- oss-3.9
npm run test:live -- ee-3.14
```

`npm run test:live` sets `KONG_LIVE_TESTS=1` and always runs two Vitest projects sequentially, `live` first and `live-destructive` second. Without `KONG_LIVE_TESTS=1`, `vitest.config.ts` omits both live projects so a plain `vitest run` executes only the offline `unit` and `contract` suites:

1. **`live`** (`test/live/**`): non-destructive resource, special-endpoint, plugin, AI, and declarative `apply` tests (with strict coverage verification across all 308 operations when run with no extra arguments).
2. **`live-destructive`** (`test/live-destructive/**`): runs gateway-wide destructive tests (`kong.deleteAll({ confirm: 'delete-everything' })` and default-tag `apply(..., { prune: true })`) that **wipe entities across the test gateway**. `scripts/test-live.sh` always finishes `live` before starting `live-destructive`. Never run `live-destructive` against a shared or production Kong instance.

You can pass specific test files or Vitest flags after the target; every argument after `<target>` is forwarded unchanged to both Vitest runs, with `--passWithNoTests` added whenever at least one extra argument is given so Vitest's own filters decide which tests run in each project:

```bash
npm run test:live -- oss-3.9 --reporter=verbose
npm run test:live -- oss-3.9 test/live/resources/services.test.ts
npm run test:live -- oss-3.9 test/live-destructive/delete-all.test.ts
```

The coverage gate runs in `strict` mode when no extra argument is given, and in `report` mode otherwise. Set `LIVE_COVERAGE=strict` (or `LIVE_COVERAGE=report`) to override the default; `scripts/test-live.sh` prints the active mode and, in `report` mode, how to force `strict`. When a live run fails, `scripts/test-live.sh` prints the tail of the Kong and DB-less Kong container logs before removing the containers.

Useful environment variables:

- `CONTAINER_ENGINE`: set to `podman` or `docker` (auto-detected if omitted: prefers `podman`, falls back to `docker`).
- `KONG_TEST_PORT_OFFSET`: non-negative multiple of `200` added to all published `127.0.0.1` test ports (default `0`). Requiring multiples of `200` keeps `oss-3.9` (`18000`–`18080`) and `ee-3.14` (`18100`–`18180`) port ranges disjoint across parallel runs. The offset is also included in the request-log file name (`coverage/live-requests-<target>-<offset>.jsonl`).
- `LIVE_COVERAGE`: set to `strict` or `report` to override the automatic live API coverage mode.
- `KONG_LIVE_ALLOW_REMOTE`: set to `1` to allow `liveKong()` and `liveDblessKong()` to target a non-loopback Admin URL. By default, non-loopback hosts are refused to prevent accidental mutation or deletion on a non-test gateway.
- `KEEP=1`: keep containers running after `npm run test:live` exits for interactive debugging. Stop them afterwards with `scripts/kong.sh down <target>`.

Containers and networks created by `scripts/kong.sh` are named with the `kac-<target>-<offset>` prefix; `scripts/kong.sh down <target>` removes only those resources (including anonymous volumes).

## Recording schemas and regenerating code

Generated TypeScript files under `src/generated/`, plugin reference pages under `docs/plugins/`, `docs/endpoints.md`, and `test/support/endpoint-calls.ts` are committed and must never be edited by hand.

To refresh recorded schemas from running test targets:

```bash
scripts/kong.sh up oss-3.9
eval "$(scripts/kong.sh env oss-3.9)"
npm run record -- --admin-url "$KONG_ADMIN_URL" --target kong-3.9
scripts/kong.sh down oss-3.9

scripts/kong.sh up ee-3.14
eval "$(scripts/kong.sh env ee-3.14)"
npm run record -- --admin-url "$KONG_ADMIN_URL" --target kong-gateway-3.14 --structure-only --only-from schemas/kong-3.9
scripts/kong.sh down ee-3.14
```

Then regenerate and verify:

```bash
npm run generate
npm run check
```

Keep `schemas/kong-gateway-3.14/` structure-only (no prose descriptions copied from the Gateway image) and preserve `NOTICE` and `LICENSES/Apache-2.0.txt` for the Kong 3.9 open-source recordings.

## Commit style

Use [Conventional Commits](https://www.conventionalcommits.org/) with small, focused commits (one logical change per commit):

- `feat:` — new library capability
- `fix:` — bug fix
- `test:` — tests and test harness changes
- `docs:` — documentation, guides, and README changes
- `build:` / `ci:` / `chore:` — tooling, workflows, and maintenance

## Cutting a release

1. Update the version in `package.json`, `package-lock.json`, `src/index.ts` (`VERSION`), and `CHANGELOG.md` (move the `[Unreleased]` notes under a `## [<version>] - <date>` heading; the publish workflow uses that section as the GitHub Release notes).
2. Run `npm run check`, `npm run build`, `npm run test:package`, `npm run docs`, `npm run docs:check`, and `npm run test:live` against both `oss-3.9` and `ee-3.14`.
3. Optionally, run the **Publish** workflow manually from the Actions tab (`gh workflow run publish.yml --ref master`). A manual run is a dry run: it runs every check and `npm publish --dry-run`, but publishes nothing.
4. Commit the release preparation, push to `master`, then create and push an annotated tag `v<version>` matching `package.json`:

   ```bash
   git tag -a v<version> -m "v<version>"
   git push origin v<version>
   ```

5. Pushing the tag starts `.github/workflows/publish.yml`. It first runs the full CI workflow (`.github/workflows/ci.yml`, including all Node checks and both live Kong targets). Once CI passes, the `publish` job runs in the `npm` GitHub environment (where repository settings can require manual approval), verifies that the tag matches `package.json` and points to a commit on `master`, runs `npm run check`, `npm run build`, and `npm run test:package`, and publishes to npm with `--provenance --access public` (using the `next` dist-tag for pre-release versions such as `3.0.0-rc.1` and `latest` otherwise). Finally, the `release` job creates the GitHub Release for the tag.

Publishing authenticates through [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers), so the repository stores no npm token. The trusted publisher for `kong-api-client` on npmjs.com must list repository `vitorecomp/kong-api-client`, workflow `publish.yml`, and environment `npm`.
