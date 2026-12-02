---
title: Pre-Function
group: Plugins
category: Serverless
---

# Pre-Function (`pre-function`)

- **Category:** Serverless
- **Kong documentation:** [https://developer.konghq.com/plugins/pre-function/](https://developer.konghq.com/plugins/pre-function/)
- **Targets:** `kong-3.9`, `kong-gateway-3.14`
- **Scopes:** `global`, `service`, `route`
- **Protocols:** `grpc`, `grpcs`, `http`, `https`, `tcp`, `tls`, `tls_passthrough`, `udp` (Kong Gateway 3.14 also: `ws`, `wss`)

> [!NOTE]
> Field descriptions come from the open-source Kong 3.9 schema; fields that exist only on Kong Gateway 3.14 are recorded as structure only. See [Kong's plugin documentation](https://developer.konghq.com/plugins/pre-function/) for full details.

## Example

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

await kong.plugins.enable('pre-function', {
  on: { route: 'my-route' },
  config: { access: ["kong.service.request.set_header('X-Gateway-Checked', 'true')"] },
});
```

## Configuration fields

| Field               | Type            | Required | Default | Description                                                                                                                                                                              |
| ------------------- | --------------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access`            | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `body_filter`       | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `certificate`       | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `header_filter`     | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `log`               | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `rewrite`           | `Array<string>` | No       | `[]`    | Custom functions, which can be user-defined, are cached and executed sequentially during specific phases: `certificate`, `rewrite`, `access`, `header_filter`, `body_filter`, and `log`. |
| `ws_client_frame`   | `Array<string>` | No       | `[]`    | Kong Gateway 3.14 only.                                                                                                                                                                  |
| `ws_close`          | `Array<string>` | No       | `[]`    | Kong Gateway 3.14 only.                                                                                                                                                                  |
| `ws_handshake`      | `Array<string>` | No       | `[]`    | Kong Gateway 3.14 only.                                                                                                                                                                  |
| `ws_upstream_frame` | `Array<string>` | No       | `[]`    | Kong Gateway 3.14 only.                                                                                                                                                                  |

## Constraints

Cross-field constraints recorded from Kong 3.9:

- At least one of `access`, `body_filter`, `certificate`, `header_filter`, `log`, or `rewrite` must be set.
