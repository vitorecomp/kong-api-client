/** A single HTTP request captured by {@link FakeFetch}. */
export interface RecordedFetchRequest {
  /** Uppercase HTTP method (for example `'GET'`). */
  method: string;
  /** Full request URL string. */
  url: string;
  /** Request headers with lowercased keys. */
  headers: Record<string, string>;
  /** Raw request body string, when a body was sent. */
  body: string | undefined;
  /** Parsed JSON request body when `body` is valid JSON, otherwise `undefined`. */
  json: unknown;
  /** `AbortSignal` passed to `fetch`, if any. */
  signal: AbortSignal | undefined;
}

/** Optional metadata when queueing a JSON or text response on {@link FakeFetch}. */
export interface FakeResponseInit {
  /** Custom response headers merged on top of default headers. */
  headers?: Record<string, string>;
  /** Custom HTTP status text. */
  statusText?: string;
}

/** Dynamic handler invoked by {@link FakeFetch} when responding to a request. */
export type FakeFetchHandler = (
  request: RecordedFetchRequest,
  init?: RequestInit,
) => Response | Promise<Response>;

/** Options when creating a {@link FakeFetch} instance. */
export interface FakeFetchOptions {
  /** Whether the global test hook tracks this instance for unexpected requests and leftover responses. Default `true`. */
  track?: boolean;
}

/** Error thrown by {@link FakeFetch} when a request arrives while the response queue is empty. */
export class UnexpectedFakeRequestError extends Error {
  /** Uppercase HTTP method of the unexpected request. */
  readonly method: string;
  /** Normalized URL of the unexpected request. */
  readonly url: string;

  constructor(method: string, url: string) {
    super(`FakeFetch: unexpected request ${method} ${url} (response queue is empty)`);
    this.name = 'UnexpectedFakeRequestError';
    this.method = method;
    this.url = url;
  }
}

type QueueEntry =
  | { kind: 'response'; response: Response }
  | { kind: 'error'; error: unknown }
  | { kind: 'handler'; handler: FakeFetchHandler };

function extractUrl(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return new URL(input).href;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return new URL(input.url).href;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

async function resolveResponseWithAbort(
  response: Response,
  signal: AbortSignal,
): Promise<Response> {
  if (signal.aborted) {
    throw abortReason(signal);
  }

  const outcome = await new Promise<
    { aborted: false; response: Response } | { aborted: true; reason: unknown }
  >((resolve) => {
    const onAbort = (): void => {
      resolve({ aborted: true, reason: abortReason(signal) });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void Promise.resolve().then(() => {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) {
        resolve({ aborted: true, reason: abortReason(signal) });
      } else {
        resolve({ aborted: false, response });
      }
    });
  });

  if (outcome.aborted) {
    throw outcome.reason;
  }
  return outcome.response;
}

function extractHeaders(input: string | URL | Request, init?: RequestInit): Record<string, string> {
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const headers = new Headers(source);
  const record: Record<string, string> = {};
  for (const [key, value] of headers.entries()) {
    record[key] = value;
  }
  return record;
}

function extractBody(init?: RequestInit): { body: string | undefined; json: unknown } {
  if (init?.body === undefined || init.body === null) {
    return { body: undefined, json: undefined };
  }
  if (typeof init.body === 'string') {
    let json: unknown;
    try {
      json = JSON.parse(init.body);
    } catch {
      json = undefined;
    }
    return { body: init.body, json };
  }
  if (init.body instanceof URLSearchParams) {
    return { body: init.body.toString(), json: undefined };
  }
  if (init.body instanceof Uint8Array) {
    return { body: new TextDecoder().decode(init.body), json: undefined };
  }
  return { body: undefined, json: undefined };
}

const trackedFakeFetches = new Set<FakeFetch>();

/**
 * Stand-in `fetch` implementation for unit and contract tests.
 * Returns queued responses in FIFO order and records every incoming request.
 */
export class FakeFetch {
  /** All requests received by this fake fetch, in call order. */
  readonly requests: RecordedFetchRequest[] = [];
  /** Requests that arrived while the response queue was empty. */
  readonly unexpectedRequests: RecordedFetchRequest[] = [];
  private readonly queue: QueueEntry[] = [];

  constructor(options?: FakeFetchOptions) {
    if (options?.track !== false) {
      trackedFakeFetches.add(this);
    }
  }

  /** Number of queued entries not yet consumed by incoming requests. */
  get pendingCount(): number {
    return this.queue.length;
  }

  /** `fetch`-compatible function bound to this instance. */
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const url = extractUrl(input);
    const headers = extractHeaders(input, init);
    const { body, json } = extractBody(init);
    const signal = init?.signal ?? undefined;

    const recorded: RecordedFetchRequest = {
      method,
      url,
      headers,
      body,
      json,
      signal,
    };
    this.requests.push(recorded);

    const entry = this.queue.shift();
    if (!entry) {
      this.unexpectedRequests.push(recorded);
      throw new UnexpectedFakeRequestError(method, url);
    }

    if (entry.kind === 'error') {
      throw entry.error;
    }
    if (entry.kind === 'handler') {
      return await entry.handler(recorded, init);
    }
    const abortSignal = signal ?? (input instanceof Request ? input.signal : undefined);
    if (abortSignal) {
      return await resolveResponseWithAbort(entry.response, abortSignal);
    }
    return entry.response;
  };

  /** Enqueues a JSON response (`Content-Type: application/json; charset=utf-8`). */
  json(body: unknown, status = 200, init?: FakeResponseInit): this {
    const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
    if (init?.headers) {
      for (const [key, value] of Object.entries(init.headers)) {
        headers.set(key, value);
      }
    }
    const response = new Response(JSON.stringify(body), {
      status,
      ...(init?.statusText !== undefined ? { statusText: init.statusText } : {}),
      headers,
    });
    this.queue.push({ kind: 'response', response });
    return this;
  }

  /** Enqueues a plain text response (`Content-Type: text/plain; charset=utf-8`). */
  text(body: string, status = 200, init?: FakeResponseInit): this {
    const headers = new Headers({ 'content-type': 'text/plain; charset=utf-8' });
    if (init?.headers) {
      for (const [key, value] of Object.entries(init.headers)) {
        headers.set(key, value);
      }
    }
    const response = new Response(body, {
      status,
      ...(init?.statusText !== undefined ? { statusText: init.statusText } : {}),
      headers,
    });
    this.queue.push({ kind: 'response', response });
    return this;
  }

  /** Enqueues an empty response (defaults to `204 No Content`). */
  empty(status = 204, init?: FakeResponseInit): this {
    const headers = new Headers(init?.headers);
    const response = new Response(null, {
      status,
      ...(init?.statusText !== undefined ? { statusText: init.statusText } : {}),
      headers,
    });
    this.queue.push({ kind: 'response', response });
    return this;
  }

  /** Enqueues a raw `Response` object. */
  response(response: Response): this {
    this.queue.push({ kind: 'response', response });
    return this;
  }

  /** Enqueues an error to be rejected when the next request is made. */
  error(error: unknown): this {
    this.queue.push({ kind: 'error', error });
    return this;
  }

  /** Enqueues a dynamic handler for the next request. */
  handler(handler: FakeFetchHandler): this {
    this.queue.push({ kind: 'handler', handler });
    return this;
  }

  /** Returns the most recently recorded request, if any. */
  lastRequest(): RecordedFetchRequest | undefined {
    return this.requests[this.requests.length - 1];
  }

  /** Clears recorded requests and any remaining queued responses. */
  reset(): void {
    this.requests.length = 0;
    this.queue.length = 0;
  }
}

/** Creates a new {@link FakeFetch} instance. */
export function createFakeFetch(options?: FakeFetchOptions): FakeFetch {
  return new FakeFetch(options);
}

/** Asserts that each given {@link FakeFetch} received no unexpected requests and has an empty queue. */
export function assertFakeFetchesClean(fakes: Iterable<FakeFetch>): void {
  const issues: string[] = [];
  for (const fake of fakes) {
    if (fake.unexpectedRequests.length > 0) {
      const summary = fake.unexpectedRequests.map((req) => `${req.method} ${req.url}`).join(', ');
      issues.push(
        `FakeFetch received ${fake.unexpectedRequests.length} unexpected request(s): ${summary}`,
      );
    }
    if (fake.pendingCount > 0) {
      issues.push(
        `FakeFetch has ${fake.pendingCount} leftover queued response(s) that were never consumed`,
      );
    }
  }
  if (issues.length > 0) {
    throw new Error(issues.join('\n'));
  }
}

/** Drains all tracked {@link FakeFetch} instances created in the current test and verifies cleanliness. */
export function verifyTrackedFakeFetches(): void {
  const fakes = [...trackedFakeFetches];
  trackedFakeFetches.clear();
  assertFakeFetchesClean(fakes);
}
