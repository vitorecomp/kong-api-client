---
title: Request Transformer
group: Plugins
category: Transformations
---

# Request Transformer (`request-transformer`)

- **Category:** Transformations
- **Kong documentation:** [https://developer.konghq.com/plugins/request-transformer/](https://developer.konghq.com/plugins/request-transformer/)
- **Targets:** `kong-3.9`, `kong-gateway-3.14`
- **Scopes:** `global`, `service`, `route`, `consumer`
- **Protocols:** `grpc`, `grpcs`, `http`, `https`, `tcp`, `tls`, `tls_passthrough`, `udp` (Kong Gateway 3.14 also: `ws`, `wss`)

> [!NOTE]
> Field descriptions come from the open-source Kong 3.9 schema, where some fields carry no prose; see [Kong's plugin documentation](https://developer.konghq.com/plugins/request-transformer/) for full details.

## Example

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

await kong.plugins.enable('request-transformer', {
  on: { route: 'my-route' },
  config: { add: { headers: ['X-Gateway:kong'] }, remove: { headers: ['X-Internal-Debug'] } },
});
```

## Configuration fields

| Field                 | Type            | Required | Default | Description                                                                                                              |
| --------------------- | --------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `add`                 | `object`        | No       | —       | —                                                                                                                        |
| `add.body`            | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `add.headers`         | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `add.querystring`     | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `append`              | `object`        | No       | —       | —                                                                                                                        |
| `append.body`         | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `append.headers`      | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `append.querystring`  | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `http_method`         | `string`        | No       | —       | A string representing an HTTP method, such as GET, POST, PUT, or DELETE. The string must contain only uppercase letters. |
| `remove`              | `object`        | No       | —       | —                                                                                                                        |
| `remove.body`         | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `remove.headers`      | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `remove.querystring`  | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `rename`              | `object`        | No       | —       | —                                                                                                                        |
| `rename.body`         | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `rename.headers`      | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `rename.querystring`  | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `replace`             | `object`        | No       | —       | —                                                                                                                        |
| `replace.body`        | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `replace.headers`     | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `replace.querystring` | `Array<string>` | No       | `[]`    | —                                                                                                                        |
| `replace.uri`         | `string`        | No       | —       | —                                                                                                                        |
