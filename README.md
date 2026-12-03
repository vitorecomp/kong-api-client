<div align="center">

# kong-api-client

**The type-safe way to drive Kong Gateway from TypeScript.**

Typed plugin configs, idempotent declarative `apply()`, AI Gateway helpers, and the full self-hosted Admin API, with zero runtime dependencies.

[![npm version](https://img.shields.io/npm/v/kong-api-client)](https://www.npmjs.com/package/kong-api-client)
[![CI](https://github.com/vitorecomp/kong-api-client/actions/workflows/ci.yml/badge.svg)](https://github.com/vitorecomp/kong-api-client/actions/workflows/ci.yml)
[![Docs](https://github.com/vitorecomp/kong-api-client/actions/workflows/docs.yml/badge.svg)](https://vitorecomp.github.io/kong-api-client/)
![Types included](https://img.shields.io/npm/types/kong-api-client)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Node.js >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12-339933)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/vitorecomp/kong-api-client/blob/master/LICENSE)

[Documentation](https://vitorecomp.github.io/kong-api-client/) · [Getting Started](./docs/getting-started.md) · [Declarative Apply](./docs/apply.md) · [AI Gateway](./docs/ai.md) · [Plugin Reference](./docs/plugins/index.md) · [Migration from 2.x](./docs/migration.md)

</div>

```bash
npm install kong-api-client
```

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

const service = await kong.services.upsert('billing', {
  name: 'billing',
  url: 'http://billing.internal:8080',
});

await kong.services.routes(service.id).upsert('billing-v1', {
  name: 'billing-v1',
  paths: ['/v1/billing'],
  protocols: ['http', 'https'],
});

// `config` is typed as RateLimitingConfig: autocomplete for every field, typos fail at compile time.
// Safe to re-run: enable() adopts the existing plugin instead of failing with 409 Conflict.
await kong.plugins.enable('rate-limiting', {
  on: { service: 'billing' },
  config: { minute: 120, policy: 'local' },
});
```

## Why kong-api-client?

Kong's Admin API is plain JSON over HTTP. Calling it with raw `fetch` works until your setup script has to run twice, a list passes 100 items, or a plugin config typo only shows up at runtime.

| Calling the Admin API by hand                                          | With kong-api-client                                                                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Plugin configs are untyped JSON; a typo surfaces as a `400` at runtime | Generated config types for all **45** open-source plugins, checked at compile time                                     |
| Re-running a setup script fails with `409 Conflict`                    | `upsert()`, `plugins.enable()`, and `apply()` are idempotent; re-applying the same config sends **zero writes**        |
| `GET /services` returns one page of 100; following `offset` is on you  | `iterate()` and `all()` follow Kong's cursor across every page                                                         |
| Drift between your intent and the gateway goes unnoticed               | `kong.apply()` diffs against Kong, previews with `dryRun`, and prunes what you removed                                 |
| Errors are a status code and an opaque body                            | `KongHttpError` with `status`, `code`, `kongName`, and per-field `fields`, plus distinct timeout and connection errors |
| Every update is a full replace or hand-rolled merge                    | `update()` takes a deep `Patch<T>` that matches Kong's own merge rules                                                 |

And because it ships no dependencies, it adds nothing to your supply chain beyond itself. Every release is published from CI with [npm provenance](https://docs.npmjs.com/generating-provenance-statements).

## Highlights

### Declarative config in TypeScript

Describe the state you want. `kong.apply()` reconciles upstreams, targets, services, routes, consumers, and plugins in dependency order, sending only the minimal `PATCH` for what changed. Preview everything first with `dryRun`:

```ts
import { Kong, type ApplyConfig } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

const config: ApplyConfig = {
  services: [{ name: 'billing', url: 'http://billing.internal:8080' }],
  routes: [
    {
      name: 'billing-api',
      service: { name: 'billing' },
      paths: ['/billing'],
      protocols: ['http', 'https'],
    },
  ],
  plugins: [
    {
      name: 'rate-limiting',
      instance_name: 'billing-rate-limit',
      route: { name: 'billing-api' },
      config: { minute: 120, policy: 'local' },
    },
  ],
};

// 1. See exactly what would change, without writing anything.
const plan = await kong.apply(config, { dryRun: true, prune: true, tag: 'managed-by:billing' });
console.log(plan.summary); // on a fresh gateway: { create: 3, update: 0, unchanged: 0, delete: 0 }

// 2. Apply it. Entities tagged 'managed-by:billing' that are no longer in the config get deleted.
const result = await kong.apply(config, { prune: true, tag: 'managed-by:billing' });
for (const change of result.changes) {
  console.log(change.action, change.type, change.key);
}
```

[Declarative Apply guide →](./docs/apply.md)

### Every plugin, fully typed

All 45 license-free plugins bundled with Kong ship with generated config interfaces, so your editor knows every field, default, and enum value:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

await kong.plugins.enable('cors', {
  on: { route: 'billing-api' },
  config: {
    origins: ['https://app.example.com'],
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

await kong.plugins.enable('key-auth', {
  on: { service: 'billing' },
  config: {
    key_names: ['X-API-Key'],
    // @ts-expect-error: `hide_credential` is not a key-auth option (it is `hide_credentials`)
    hide_credential: true,
  },
});
```

Custom, third-party, and Enterprise plugins work through the same methods, with `config` typed as `Record<string, unknown>`. [Plugins guide →](./docs/plugins.md) · [Reference for all 45 plugins →](./docs/plugins/index.md)

### AI Gateway in one call

Stand up an LLM route (service, route, and `ai-proxy` plugin) with `kong.ai.llmRoute()`, then layer prompt guards and templates on top:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

const chat = await kong.ai.llmRoute({
  name: 'assistant-chat',
  paths: ['/v1/chat'],
  protocols: ['http', 'https'],
  provider: 'openai',
  model: 'gpt-4o-mini',
  auth: {
    headerName: 'Authorization',
    headerValue: `Bearer ${process.env.OPENAI_API_KEY ?? ''}`,
  },
});

await kong.ai.promptGuard(
  { route: chat.route.id },
  { deny_patterns: ['ignore previous instructions'], allow_all_conversation_history: false },
);
```

[AI Gateway guide →](./docs/ai.md)

### Pagination, deep patches, and errors that tell you what went wrong

```ts
import { Kong, KongHttpError } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001', timeoutMs: 5_000 });

// Stream every route across all pages, filtered by tag.
for await (const route of kong.routes.iterate({ tags: ['public'] })) {
  console.log(route.name, route.paths);
}

// Deep PATCH: changes one nested field and keeps every sibling health-check setting.
await kong.upstreams.update('billing-pool.internal', {
  healthchecks: { active: { concurrency: 12 } },
});

try {
  await kong.services.create({ host: 'billing.internal', port: 99_999 });
} catch (error) {
  if (error instanceof KongHttpError) {
    // 400 'schema violation' { port: 'value should be between 0 and 65535' }
    console.error(error.status, error.kongName, error.fields);
  }
}
```

[Resources guide →](./docs/resources.md) · [Error Handling guide →](./docs/errors.md)

### Operational endpoints and an escape hatch

Node status, schema validation, upstream health, DB-less config loading, clustering, cache, and more, plus `kong.request()` for any path outside the typed surface:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

const status = await kong.node.status();
const check = await kong.schemas.validatePlugin({
  name: 'key-auth',
  config: { key_names: ['X-API-Key'] },
});
const health = await kong.upstreams.health('billing-pool.internal');

const raw = await kong.request<{ database: { reachable: boolean } }>({
  method: 'GET',
  path: '/status',
});

console.log(status.server.total_requests, check.message, health.node_id, raw.database.reachable);
```

[Admin Endpoints guide →](./docs/admin-endpoints.md)

## Client surface at a glance

| Area                       | Properties & methods                                                                                                                                    | Guide                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Core traffic resources     | `kong.services`, `kong.routes`, `kong.consumers`, `kong.plugins`, `kong.upstreams`                                                                      | [Resources](./docs/resources.md)                                            |
| TLS, crypto & secrets      | `kong.certificates`, `kong.caCertificates`, `kong.snis`, `kong.vaults`, `kong.keys`, `kong.keySets`, `kong.acmeStorage`, `kong.sessions`                | [Resources](./docs/resources.md)                                            |
| Consumer credentials       | `kong.acls`, `kong.basicAuths`, `kong.hmacAuths`, `kong.jwts`, `kong.keyAuths`, `kong.oauth2`, `kong.oauth2Tokens`                                      | [Resources](./docs/resources.md)                                            |
| Nested collections & links | `services.routes()`, `services.plugins()`, `routes.plugins()`, `routes.service()`, `upstreams.targets()`, `consumers.keyAuth()`, `keySets.keys()`, etc. | [Resources](./docs/resources.md) · [Endpoint Coverage](./docs/endpoints.md) |
| Plugins & metadata         | `kong.plugins.enable()`, `kong.plugins.findOnScope()`, typed `PluginCollection`, `PLUGINS` metadata                                                     | [Plugins](./docs/plugins.md)                                                |
| Operational namespaces     | `kong.node`, `kong.schemas`, `kong.tags`, `kong.cache`, `kong.config`, `kong.debug`, `kong.clustering`, `kong.acme`, `kong.proxyCache`, upstream health | [Admin Endpoints](./docs/admin-endpoints.md)                                |
| AI Gateway                 | `kong.ai.llmRoute()`, `proxy()`, `promptGuard()`, `promptDecorator()`, `promptTemplate()`, `requestTransformer()`, `responseTransformer()`              | [AI Gateway](./docs/ai.md)                                                  |
| Declarative & test helpers | `kong.apply(config, options?)`, `kong.deleteAll({ confirm: 'delete-everything' })`                                                                      | [Declarative Apply](./docs/apply.md)                                        |
| Escape hatch               | `kong.request<T>(options)`: raw Admin API requests reusing the configured `adminUrl`, `headers`, `timeoutMs`, and error parsing                         | [Getting Started](./docs/getting-started.md)                                |

In total: 20 top-level resource collections and 308 typed operations covering 125 Admin API endpoints. See the [Endpoint Coverage](./docs/endpoints.md) matrix for every one.

## Configuration

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({
  adminUrl: 'https://kong-admin.internal:8444', // path prefixes are supported
  headers: async () => ({
    'Kong-Admin-Token': process.env.KONG_ADMIN_TOKEN ?? '', // static object or (async) factory
  }),
  timeoutMs: 10_000,
});
```

Every method also accepts an `AbortSignal` for cancellation. The package is ESM and has no top-level `await`, so `require('kong-api-client')` works from CommonJS on Node.js 22.12+. [Getting Started guide →](./docs/getting-started.md)

## Compatibility

| Runtime / tool | Supported                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Node.js        | **22.12+**, tested in CI on 22.12.0, 22, 24, and 26                                                                       |
| Kong Gateway   | **Kong 3.9** (OSS, `kong:3.9.5`) and **Kong Gateway 3.14** (`kong/kong-gateway:3.14.0.18`, no license), tested live in CI |
| TypeScript     | Shipped declarations checked with **5.8, 6.0, and 7.0** (ESM and CommonJS consumers, `skipLibCheck: false`)               |

On both Kong targets, 305 of the 308 operations return `2xx` against a real gateway in CI (the other 3 are documented exceptions), alongside live tests for all 45 plugins, the AI helpers, and `apply`. Other Kong versions may work but are not tested here. Enterprise-licensed features and Konnect (workspaces, RBAC, consumer groups, licensed plugins) are out of scope for the typed surface but reachable through `kong.request()`.

<details>
<summary><strong>Good to know</strong></summary>

- **Pass route `protocols` explicitly:** Kong 3.9 defaults routes to `['http', 'https']`, whereas Kong Gateway 3.14 defaults to `['https']`. Specify `protocols` whenever routes should serve plain HTTP proxy traffic on both targets.
- **`update()` (`PATCH`) vs. `upsert()` (`PUT`):** `update()` merges nested records field by field and replaces arrays and maps whole; `upsert()` replaces the entire entity and resets omitted fields to Kong's defaults. On `keys` and `keySets`, Kong rejects `PUT` by `name` with `500`, so `upsert()` requires a UUID `id` (and `PUT` on upstream `targets` never creates a missing target).
- **Automatic plugin adoption:** both `kong.plugins.enable()` and `kong.apply()` adopt an existing plugin of the same name on the target scope (for example one created without an `instance_name`), keeping its `id` and updating it in place instead of failing with `409 Conflict`.
- **No client-side validation:** payloads go to Kong as-is and Kong's own errors come back as `KongHttpError`. Request headers and bodies are never attached to errors, though errors do carry the request path and Kong's response (see [Error Handling](./docs/errors.md)).

</details>

<details>
<summary><strong>All 45 supported plugins</strong></summary>

| Category                   | Plugins                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| AI (6)                     | `ai-prompt-decorator`, `ai-prompt-guard`, `ai-prompt-template`, `ai-proxy`, `ai-request-transformer`, `ai-response-transformer`                 |
| Analytics & Monitoring (5) | `datadog`, `opentelemetry`, `prometheus`, `statsd`, `zipkin`                                                                                    |
| Authentication (7)         | `basic-auth`, `hmac-auth`, `jwt`, `key-auth`, `ldap-auth`, `oauth2`, `session`                                                                  |
| Logging (6)                | `file-log`, `http-log`, `loggly`, `syslog`, `tcp-log`, `udp-log`                                                                                |
| Security (4)               | `acme`, `bot-detection`, `cors`, `ip-restriction`                                                                                               |
| Serverless (4)             | `aws-lambda`, `azure-functions`, `post-function`, `pre-function`                                                                                |
| Traffic Control (8)        | `acl`, `proxy-cache`, `rate-limiting`, `redirect`, `request-size-limiting`, `request-termination`, `response-ratelimiting`, `standard-webhooks` |
| Transformations (5)        | `correlation-id`, `grpc-gateway`, `grpc-web`, `request-transformer`, `response-transformer`                                                     |

Each one has a reference page with its configuration fields, defaults, constraints, scopes, and protocols in the [Plugin Reference](./docs/plugins/index.md).

</details>

## Upgrading from 2.x

Version 3.0 is a complete TypeScript rewrite with a new API: named exports, resource collections such as `kong.services`, and `kong.apply()` in place of `init()`. The [Migration from 2.x guide](./docs/migration.md) has a call-by-call upgrade table and before/after examples.

## Documentation

The [documentation site](https://vitorecomp.github.io/kong-api-client/) has the full API reference and these guides:

| Guide                                            | Covers                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| [Getting Started](./docs/getting-started.md)     | Installation, client options, first service/route/consumer/plugin, cancellation, and `kong.request()`                     |
| [Resources](./docs/resources.md)                 | All 20 top-level collections, nested collections, singletons, `Patch<T>` merge rules, pagination, and tags                |
| [Plugins](./docs/plugins.md)                     | `kong.plugins.enable()`, scopes, adoption, `findOnScope()`, `PLUGINS` metadata, and proxy propagation notes               |
| [Admin Endpoints](./docs/admin-endpoints.md)     | `node`, `schemas`, `tags`, `cache`, DB-less `config`, `debug`, `clustering`, `acme`, `proxyCache`, upstreams              |
| [Declarative Apply](./docs/apply.md)             | `kong.apply()` order, diff rules, `dryRun`, `prune`, `KongApplyError`, inline vs. variable types, `deleteAll()`           |
| [AI Gateway](./docs/ai.md)                       | `kong.ai.llmRoute()`, dummy service URL, header/param auth, `upstreamUrl`, and all six AI plugin helpers                  |
| [Endpoint Coverage](./docs/endpoints.md)         | Complete generated matrix of all 141 recorded endpoints (125 served across 308 operations, 16 excluded)                   |
| [Error Handling](./docs/errors.md)               | Error hierarchy (`KongHttpError`, `KongTimeoutError`, `KongConnectionError`, `KongApplyError`) & sensitive data in errors |
| [Migration from 2.x](./docs/migration.md)        | Breaking changes, call-by-call upgrade table, before/after examples, and 2.x defects fixed in 3.0                         |
| [Plugin Reference (45)](./docs/plugins/index.md) | Generated configuration field tables, defaults, constraints, scopes, protocols, and examples for all 45 plugins           |

## Contributing

Issues and pull requests are welcome. To get a working checkout:

```bash
npm ci
npm run check                  # typecheck, lint, format, generated-code check, unit + contract tests
npm run test:live -- oss-3.9   # live tests against a real Kong in a container
```

See the [Contributing Guide](https://github.com/vitorecomp/kong-api-client/blob/master/CONTRIBUTING.md) for container engine setup, schema recording, and the release process, the [Changelog](https://github.com/vitorecomp/kong-api-client/blob/master/CHANGELOG.md) for release notes, the [Security Policy](https://github.com/vitorecomp/kong-api-client/blob/master/SECURITY.md) for vulnerability reporting, and the [Code of Conduct](https://github.com/vitorecomp/kong-api-client/blob/master/CODE_OF_CONDUCT.md).

## License

MIT. See [LICENSE](./LICENSE).

The recorded Kong schemas (`schemas/kong-3.9/`) and the field descriptions derived from them are licensed under the Apache License 2.0. See [NOTICE](./NOTICE) and [LICENSES/Apache-2.0.txt](./LICENSES/Apache-2.0.txt).
