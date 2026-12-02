---
title: Getting Started
group: Guides
---

# Getting Started

> [!NOTE]
> `kong-api-client` 3.0 is currently a **release candidate** (`3.0.0-rc.1`). Once published to npm, install it from the `next` dist-tag (`npm install kong-api-client@next`). Plain `npm install kong-api-client` still installs 2.x, which has a different API (see [Migration from 2.x](./migration.md)).

`kong-api-client` is a TypeScript client for the Admin API of a self-hosted Kong Gateway. It uses Node's built-in `fetch` and has zero runtime dependencies.

## Requirements

- **Node.js 22.12** or later
- **ESM** (`import { Kong } from 'kong-api-client'`) or **CommonJS** (`const { Kong } = require('kong-api-client')` on Node 22.12+, since the package has no top-level `await`)

## Install

Install the 3.0 release candidate from the `next` dist-tag (available once published):

```bash
npm install kong-api-client@next
```

Plain `npm install kong-api-client` still installs 2.x. Upgrading from 2.x? See [Migration from 2.x](./migration.md).

## Creating a client

Pass the Admin API URL in `KongOptions`:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({
  adminUrl: 'http://localhost:8001',
});
```

### Options

- `adminUrl` (required, `string | URL`): Base URL of the Kong Admin API. Must use `http:` or `https:` and must not include a username or password (pass credentials via `headers` instead). Trailing slashes are trimmed and any path prefix (for example `https://gateway.example.com/kong-admin`) is preserved on every request. Invalid, non-HTTP(S), or credentialed URLs throw `KongError` at construction without echoing the URL in the error message.
- `headers` (optional): Static headers object or a synchronous/asynchronous function called once per request. Useful for Admin API authentication headers or rotating tokens.
- `timeoutMs` (optional, default `30000`): Per-request timeout in milliseconds. Set to `0` to disable timeouts.
- `followRedirects` (optional, default `false`): By default requests use `redirect: 'manual'`, so HTTP `3xx` responses throw `KongHttpError` instead of forwarding headers to another origin. Set `followRedirects: true` to restore `redirect: 'follow'`.
- `fetch` (optional, default `globalThis.fetch`): Custom `fetch` implementation for custom TLS agents, proxies, or tests.

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({
  adminUrl: 'https://gateway.example.com/kong-admin',
  headers: () => ({
    'Kong-Admin-Token': process.env.KONG_ADMIN_TOKEN ?? '',
  }),
  timeoutMs: 10_000,
});
```

## Creating a service, route, consumer, and plugin

Every Kong entity is a plain JSON object matching Kong's Admin API schema (snake_case fields). The client performs no client-side validation — Kong is the authority and any validation errors are returned as `KongHttpError`.

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

// Create or replace a service using Kong's shorthand `url` field
const service = await kong.services.upsert('orders', {
  name: 'orders',
  url: 'http://orders.internal:8080',
  retries: 3,
});

// Create or replace a route attached to that service.
// Always pass `protocols` explicitly: Kong 3.9 defaults to ['http', 'https'],
// while Kong Gateway 3.14 defaults to ['https'].
const route = await kong.services.routes(service.id).upsert('orders-v1', {
  name: 'orders-v1',
  paths: ['/v1/orders'],
  protocols: ['http', 'https'],
});

// Create a consumer and an API key credential for it
const consumer = await kong.consumers.upsert('alice', {
  username: 'alice',
  custom_id: 'user-42',
});

// Omit `key` to let Kong generate a unique API key
const credential = await kong.consumers.keyAuth(consumer.id).create({});

// Attach a typed plugin to the route (`enable` is idempotent and `config` is checked as RateLimitingConfig)
const plugin = await kong.plugins.enable('rate-limiting', {
  on: { route: route.id },
  config: {
    minute: 120,
    policy: 'local',
  },
});

console.log({
  serviceId: service.id,
  routeId: route.id,
  credentialKey: credential.key,
  minuteLimit: plugin.config.minute,
});
```

## Reading, updating, and deleting

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

// `get` throws KongHttpError (status 404) if missing; `find` returns undefined
const existing = await kong.services.find('orders');

if (existing) {
  // `update` sends PATCH: omitted fields keep their existing values
  const patched = await kong.services.update(existing.id, { retries: 5 });
  console.log(patched.retries, patched.host);

  // Delete routes before their service: Kong rejects deleting a service while
  // routes still reference it. Collect the list first rather than deleting
  // while paging through a collection. Deleting a route also removes plugins attached to it.
  const routes = await kong.services.routes(existing.id).all();
  for (const route of routes) {
    await kong.routes.delete(route.id);
  }

  // `delete` sends DELETE and resolves to void
  await kong.services.delete(existing.id);
}

// Deleting a consumer also deletes its credentials (such as key-auth keys)
const consumer = await kong.consumers.find('alice');
if (consumer) {
  await kong.consumers.delete(consumer.id);
}
```

## Cancelling requests

Every resource and operational method accepts `{ signal?: AbortSignal }` as its last argument, and `kong.apply()` and `kong.deleteAll()` accept `signal` in their options object as well:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

// Cancel the listing if it does not finish within 5 seconds
const services = await kong.services.all({ size: 50 }, { signal: AbortSignal.timeout(5_000) });
console.log(services.length);
```

## Escape hatch for other Admin API endpoints

Use `kong.request()` to call any Admin API path directly while keeping your configured `adminUrl`, `headers`, `timeoutMs`, and error parsing:

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

interface KongStatus {
  database: { reachable: boolean };
}

const status = await kong.request<KongStatus>({
  method: 'GET',
  path: '/status',
});

console.log(status.database.reachable);
```

## Supported Kong versions

`kong-api-client` is generated from and tested live against:

- **Kong 3.9** (open source, `kong:3.9.5`)
- **Kong Gateway 3.14** (`kong/kong-gateway:3.14.0.18`) running **without a license**

Fields or enum values specific to one target are documented in the generated JSDoc comments (for example `Kong Gateway 3.14 only`). Enterprise-only features that require a license (workspaces, RBAC, consumer groups, licensed plugins) are out of scope, though reachable via `kong.request()`.

## Next steps

- [Resources](./resources.md) — collections, nested resources, singletons, pagination, and tag filters
- [Plugins](./plugins.md) — idempotent `kong.plugins.enable()`, scopes, adoption, `findOnScope`, and `PLUGINS` metadata
- [Admin Endpoints](./admin-endpoints.md) — node status, schemas, tags, cache, DB-less config, log levels, clustering, ACME, proxy-cache, and upstream health
- [Declarative Apply](./apply.md) — idempotent `kong.apply()`, diff rules, `dryRun`, `prune`, `KongApplyError`, and `kong.deleteAll()`
- [AI Gateway](./ai.md) — `kong.ai.llmRoute()` and typed helpers for Kong's six AI plugins
- [Endpoint Coverage](./endpoints.md) — every Admin API endpoint and the call that serves it
- [Error Handling](./errors.md) — error classes, Kong validation details, timeouts, and aborts
- [Plugin Reference](./plugins/index.md) — configuration tables for all 45 first-class plugins
- [Migration from 2.x](./migration.md) — call-by-call upgrade table from `kong-api-client` 2.x
