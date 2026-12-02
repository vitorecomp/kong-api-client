## Summary

<!-- Describe what changed and why. -->

## Related issue

<!-- Closes #... (if applicable) -->

## Checklist

See [CONTRIBUTING.md](https://github.com/vitorecomp/kong-api-client/blob/master/CONTRIBUTING.md) for details on each check.

- [ ] `npm run check` passes (`typecheck`, `lint`, `format:check`, `generate:check`, and `npm test` with coverage)
- [ ] `npm run build` and `npm run test:package` pass
- [ ] `npm run docs` and `npm run docs:check` pass (if docs or doc comments changed)
- [ ] `npm run test:live -- oss-3.9` and `npm run test:live -- ee-3.14` pass (if runtime, resource, plugin, or Kong behavior changed)
- [ ] Generated files (`src/generated/`, `docs/plugins/`, `docs/endpoints.md`, `test/support/endpoint-calls.ts`) were updated via `npm run generate`, not edited by hand (if applicable)
- [ ] Commits follow [Conventional Commits](https://www.conventionalcommits.org/)
