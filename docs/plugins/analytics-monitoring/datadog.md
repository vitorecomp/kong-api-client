---
title: Datadog
group: Plugins
category: Analytics & Monitoring
---

# Datadog (`datadog`)

- **Category:** Analytics & Monitoring
- **Kong documentation:** [https://developer.konghq.com/plugins/datadog/](https://developer.konghq.com/plugins/datadog/)
- **Targets:** `kong-3.9`, `kong-gateway-3.14`
- **Scopes:** `global`, `service`, `route`, `consumer`
- **Protocols:** `grpc`, `grpcs`, `http`, `https`, `tcp`, `tls`, `tls_passthrough`, `udp` (Kong Gateway 3.14 also: `ws`, `wss`)

> [!NOTE]
> Field descriptions come from the open-source Kong 3.9 schema. Fields that exist only on Kong Gateway 3.14 are recorded as structure only, and some Kong 3.9 fields carry no prose; see [Kong's plugin documentation](https://developer.konghq.com/plugins/datadog/) for full details.

## Example

```ts
import { Kong } from 'kong-api-client';

const kong = new Kong({ adminUrl: 'http://localhost:8001' });

await kong.plugins.enable('datadog', {
  on: { route: 'my-route' },
  config: { host: '10.0.0.10', port: 8125, prefix: 'kong' },
});
```

## Configuration fields

| Field                           | Type                                                                                                        | Required | Default         | Description                                                                                                                                                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `consumer_tag`                  | `string`                                                                                                    | No       | `'consumer'`    | String to be attached as tag of the consumer.                                                                                                                                                                                                    |
| `flush_timeout`                 | `number`                                                                                                    | No       | —               | Optional time in seconds. If `queue_size` > 1, this is the max idle time before sending a log with less than `queue_size` records. Deprecated: datadog: config.flush_timeout is deprecated, please use config.queue.max_coalescing_delay instead |
| `host`                          | `string`                                                                                                    | No       | `'localhost'`   | A string representing a host name, such as example.com.                                                                                                                                                                                          |
| `metrics`                       | `Array<object>`                                                                                             | No       | 6 default items | List of metrics to be logged.                                                                                                                                                                                                                    |
| `metrics[].consumer_identifier` | `'consumer_id' \| 'custom_id' \| 'username'`                                                                | No       | —               | Authenticated user detail                                                                                                                                                                                                                        |
| `metrics[].name`                | `'kong_latency' \| 'latency' \| 'request_count' \| 'request_size' \| 'response_size' \| 'upstream_latency'` | Yes      | —               | Datadog metric’s name                                                                                                                                                                                                                            |
| `metrics[].sample_rate`         | `number`                                                                                                    | No       | —               | Sampling rate                                                                                                                                                                                                                                    |
| `metrics[].stat_type`           | `'counter' \| 'distribution' \| 'gauge' \| 'histogram' \| 'meter' \| 'set' \| 'timer'`                      | Yes      | —               | Determines what sort of event the metric represents                                                                                                                                                                                              |
| `metrics[].tags`                | `Array<string>`                                                                                             | No       | —               | List of tags                                                                                                                                                                                                                                     |
| `port`                          | `number`                                                                                                    | No       | `8125`          | An integer representing a port number between 0 and 65535, inclusive.                                                                                                                                                                            |
| `prefix`                        | `string`                                                                                                    | No       | `'kong'`        | String to be attached as a prefix to a metric's name.                                                                                                                                                                                            |
| `queue`                         | `object`                                                                                                    | No       | —               | —                                                                                                                                                                                                                                                |
| `queue.concurrency_limit`       | `-1 \| 1`                                                                                                   | No       | `1`             | The number of of queue delivery timers. -1 indicates unlimited.                                                                                                                                                                                  |
| `queue.initial_retry_delay`     | `number`                                                                                                    | No       | `0.01`          | Time in seconds before the initial retry is made for a failing batch.                                                                                                                                                                            |
| `queue.max_batch_size`          | `number`                                                                                                    | No       | `1`             | Maximum number of entries that can be processed at a time.                                                                                                                                                                                       |
| `queue.max_bytes`               | `number`                                                                                                    | No       | —               | Maximum number of bytes that can be waiting on a queue, requires string content.                                                                                                                                                                 |
| `queue.max_coalescing_delay`    | `number`                                                                                                    | No       | `1`             | Maximum number of (fractional) seconds to elapse after the first entry was queued before the queue starts calling the handler.                                                                                                                   |
| `queue.max_entries`             | `number`                                                                                                    | No       | `10000`         | Maximum number of entries that can be waiting on the queue.                                                                                                                                                                                      |
| `queue.max_retry_delay`         | `number`                                                                                                    | No       | `60`            | Maximum time in seconds between retries, caps exponential backoff.                                                                                                                                                                               |
| `queue.max_retry_time`          | `number`                                                                                                    | No       | `60`            | Time in seconds before the queue gives up calling a failed handler for a batch.                                                                                                                                                                  |
| `queue_size`                    | `number`                                                                                                    | No       | —               | Maximum number of log entries to be sent on each message to the upstream server. Deprecated: datadog: config.queue_size is deprecated, please use config.queue.max_batch_size instead                                                            |
| `retry_count`                   | `number`                                                                                                    | No       | —               | Number of times to retry when sending data to the upstream server. Deprecated: datadog: config.retry_count no longer works, please use config.queue.max_retry_time instead                                                                       |
| `service_name_tag`              | `string`                                                                                                    | No       | `'name'`        | String to be attached as the name of the service.                                                                                                                                                                                                |
| `status_tag`                    | `string`                                                                                                    | No       | `'status'`      | String to be attached as the tag of the HTTP status.                                                                                                                                                                                             |
| `route_name_tag`                | `string`                                                                                                    | No       | —               | Kong Gateway 3.14 only.                                                                                                                                                                                                                          |

## Constraints

Cross-field constraints recorded from Kong 3.9:

- When `metrics[].stat_type` is one of `'counter'` or `'gauge'`, `metrics[].sample_rate` is required.
