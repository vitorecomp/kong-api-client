# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.0.1] - 2026-12-02

### Changed

- Rewrote the README for a faster first read: install command and a runnable example up front, a comparison with calling the Admin API by hand, feature highlights with compile-checked examples, a configuration section, and a compact compatibility table, with plugin lists and caveats moved into collapsible sections.

## [3.0.0] - 2026-12-02

### Added

- Complete TypeScript rewrite targeting **Node.js 22.12+** with native `fetch` and zero runtime dependencies (ESM package, also loadable via CommonJS `require()` on Node 22.12+), verified live against **Kong 3.9** (OSS) and **Kong Gateway 3.14** (unlicensed).
- Typed `Kong` client and `Transport` supporting `adminUrl` path prefixes (`http:`/`https:` only, rejecting embedded usernames or passwords without echoing the URL), static or async `headers` factories, configurable `timeoutMs`, `redirect: 'manual'` by default (with `followRedirects?: boolean` to opt in), custom `fetch`, URL path-segment encoding (`segment()`, rejecting non-strings, `''`, `.`, and `..` before sending a request), and `AbortSignal` cancellation.
- Generated entity and resource clients for all 20 first-class top-level Admin API resources (`services`, `routes`, `consumers`, `plugins`, `upstreams`, `certificates`, `snis`, `caCertificates`, `vaults`, `keys`, `keySets`, `acls`, `basicAuths`, `hmacAuths`, `jwts`, `keyAuths`, `oauth2` via `OAuth2Resource`, `oauth2Tokens` via `OAuth2TokensResource`, `sessions`, `acmeStorage`), nested collections (including `upstreams.targets`), and related singletons — covering 125 of 141 recorded Admin API endpoints through 308 typed operations.
- Recursive `Patch<T>` typing for `update()` (`PATCH`), matching Kong's semantics: nested records merge field by field at any depth while arrays and maps are replaced as a whole.
- Non-resource Admin API namespaces: `kong.node` (including `dnsStatus`), `kong.schemas`, `kong.tags`, `kong.cache`, `kong.config` (DB-less, with `load()` returning `LoadedConfig | undefined`, resolving `undefined` on `304 Not Modified`, and serializing object payloads as JSON strings when `checkHash: true`), `kong.debug`, `kong.clustering` (hybrid Control Plane), `kong.acme`, `kong.proxyCache`, plus `kong.upstreams` health/target history/manual health helpers and `kong.plugins` `enabledNames()` and legacy `schema()`.
- Generated input config interfaces (`ConfigOf<N>` / `XxxConfig`), returned config shapes (`ReturnedPluginConfigs` / `ReturnedConfigOf<N>` for `Plugin<N>['config']`), `RequiredConfigPluginName` (requiring `config` in `create`, `upsert`, `plugins.enable()`, and `ApplyConfig.plugins` for the 16 plugins with required config fields lacking defaults, while staying optional for other plugins, custom names, and `update()`), and `PLUGINS` runtime metadata (`protocols` for cross-target common protocols and `protocolsByTarget` for exact per-target lists) for all 45 open-source Kong plugins.
- `PluginCollection`, idempotent `kong.plugins.enable()` with one-to-one collision-free derived `instance_name` encoding (`~XX` uppercase hex per part for ASCII outside `[A-Za-z0-9_-]`, parts joined with `.`) and automatic scope adoption, and `kong.plugins.findOnScope()`.
- Declarative `kong.apply(config, options?)` reconciling 10 resource types in dependency order with field/set/map/URL/target-address diffing (including symmetric deduplication for partly declared record sets), plugin adoption, `dryRun` (matching real-run `prune` deletes for adopted or renamed entities), tag-scoped `prune`, `signal` cancellation (wrapped in `KongApplyError` with partial `result`), and `KongApplyError` (`failed.action: 'read' | 'create' | 'update' | 'delete'`).
- `kong.deleteAll({ confirm: 'delete-everything', signal? })` for wiping test gateways in reverse dependency order, returning `{ deleted, skipped }` (`DeleteAllCollection` exported), skipping collections that return `404` when a plugin is not loaded, and throwing `KongError` if deletes make no progress.
- AI Gateway helpers (`kong.ai`): single-call `llmRoute()` plus typed helpers for `ai-proxy`, `ai-prompt-guard`, `ai-prompt-decorator`, `ai-prompt-template`, `ai-request-transformer`, and `ai-response-transformer`.
- Full cursor pagination (`list`, `iterate`, `all`), exported `paginate()` and `collectAll()` helpers for single-page endpoints (`tags.list`, `clustering.dataPlanes`, `upstreams.allTargets`), and `TagFilter` support (`string`, `string[]` / `{ all }`, `{ any }`).
- Structured error hierarchy: `KongError`, `KongHttpError` (with `status`, `method`, `path`, `code`, `kongName`, `fields`, `body`, including `3xx` redirects when `followRedirects` is `false`), `KongConnectionError`, `KongTimeoutError`, and `KongApplyError` (`failed`, `result`, `cause`).
- Escape hatch `kong.request()` for calling any Admin API endpoint directly.
- TypeDoc documentation site with hand-written guides (Getting Started, Resources, Plugins, Admin Endpoints, Declarative Apply, AI Gateway, Error Handling, Migration from 2.x), generated Endpoint Coverage matrix, 45 categorized plugin reference pages (including normalized Kong 3.9 `entity_checks` constraints and per-target protocol notes, also emitted in config/entity input JSDoc), API reference with `notDocumented` validation enabled, and compile-checked documentation examples.
- Automated package tarball verification (`npm run test:package`) testing packed contents (without source maps), isolated install, and ESM/CommonJS runtime and `skipLibCheck: false` type-checking across TypeScript 5.8, 6.0, and 7.0.

### Changed

- Replaced the 2.x default export and flat `add*`/`find*`/`update*`/`delete*` methods with named exports and resource collections (`kong.services`, `kong.routes`, `kong.consumers`, `kong.plugins`, etc.). See `docs/migration.md`.
- Replaced `kong.init()` and `kong.clean()` with `kong.apply(config, options?)` and `kong.deleteAll({ confirm: 'delete-everything' })`.
- Removed client-side entity validation in favour of forwarding payloads to Kong and surfacing Kong's structured errors.

### Fixed

- Updates now send patched fields to Kong via `PATCH`.
- Listing collections via `iterate()` and `all()` now traverses all pages past Kong's 100-item default page size.
- Re-applying an identical declarative configuration via `kong.apply()` is idempotent with zero write requests instead of failing with `409 Conflict` as 2.x `init()` did.
- Returned entities are no longer mutated with a `kongUrl` property.
- Deletion by key works without throwing internal lookup errors.
- Missing or invalid `adminUrl` throws `KongError` consistently.

### Removed

- Removed `axios`, `validator`, Babel, Jest, and the 2.x wrapper classes (`Service`, `Route`, `Consumer`, `Plugin`).

[unreleased]: https://github.com/vitorecomp/kong-api-client/compare/v3.0.1...HEAD
[3.0.1]: https://github.com/vitorecomp/kong-api-client/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/vitorecomp/kong-api-client/commits/v3.0.0
