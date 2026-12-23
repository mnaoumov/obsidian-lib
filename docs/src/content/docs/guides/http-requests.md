---
title: HTTP requests
description: Request a URL without CORS, with a timeout, an abort signal, FormData bodies, a streamed response and a fetch adapter for SDKs.
---

Obsidian's `requestUrl` reaches any URL without CORS restrictions, but it cannot be aborted, has no timeout, takes only a `string` or `ArrayBuffer` body, buffers the whole response, and hangs on a URL it cannot handle. `@mnaoumov/obsidian-lib/request-url` wraps it with the missing parts, and every helper there works on desktop and mobile.

## `requestUrlEx`

`requestUrlEx` takes the same request as `requestUrl`, plus an `abortSignal` and a `timeoutInMilliseconds`, and a `body` that may be anything `fetch` accepts: a `string`, an `ArrayBuffer`, a typed array, a `Blob` or `File`, `URLSearchParams`, `FormData` or a `ReadableStream`.

```ts
import { requestUrlEx } from '@mnaoumov/obsidian-lib/request-url';

const formData = new FormData();
formData.append('note', new File(['# Title'], 'note.md', { type: 'text/markdown' }));

const response = await requestUrlEx({
  body: formData,
  method: 'POST',
  timeoutInMilliseconds: 10_000,
  url: 'https://example.com/upload'
});
console.log(response.json);
```

A `FormData` body is encoded as `multipart/form-data` and gets the `Content-Type` with its boundary. A `URLSearchParams` body gets `application/x-www-form-urlencoded`, and a `Blob` body its own type. A `Content-Type` header or a `contentType` you pass yourself wins over the derived one.

The URL is checked before anything is sent: one that does not parse, or whose protocol is not `http:` or `https:` (an `app://` resource URL, a missing scheme), rejects at once with a `TypeError`, where `requestUrl` would never settle.

An abort or a timeout rejects the promise at once with the signal's reason, a `TimeoutError` `DOMException` for the timeout. `requestUrl` itself cannot be cancelled, so the request still runs to its end in the background and its result is dropped. When the request itself has to stop, see [Cancel a request for real](#cancel-a-request-for-real).

## `RequestUrlError`

A status of 400 or higher throws a `RequestUrlError`, which carries the `status`, the response `headers`, the body as `text` and a `json()` parser, beside the `method` and the `url`. Its message names all of them, with the body shortened to 200 characters. Pass `shouldThrowOnHttpError: false` to get the response back instead.

```ts
import {
  RequestUrlError,
  requestUrlEx
} from '@mnaoumov/obsidian-lib/request-url';

try {
  await requestUrlEx({ url: 'https://api.example.com/items/42' });
} catch (error) {
  if (error instanceof RequestUrlError && error.status === 404) {
    console.log('Not found:', error.text);
  } else {
    throw error;
  }
}
```

## `requestUrlStream`

`requestUrlStream` takes the same parameters and returns the `status`, the `headers`, the final `url` and the body as a `ReadableStream<Uint8Array>`. Use it for server-sent events, a model's token stream or a large download.

```ts
import { requestUrlStream } from '@mnaoumov/obsidian-lib/request-url';

const response = await requestUrlStream({ url: 'https://example.com/events' });
const reader = response.body.getReader();
const textDecoder = new TextDecoder();
for (;;) {
  const result = await reader.read();
  if (result.done) {
    break;
  }
  console.log(textDecoder.decode(result.value, { stream: true }));
}
```

On desktop the request goes through `node:http` / `node:https`: the body arrives as the server sends it, an abort really closes the connection, and redirects are followed the way `fetch` follows them. Node does not read the system proxy settings or certificate store, so on a machine that reaches the internet only through a proxy, or that intercepts TLS with its own root certificate, use `requestUrlEx` instead.

On mobile it goes through `requestUrl` and the whole body arrives as one chunk, unless [`shouldTryFetchFirst`](#cancel-a-request-for-real) is on and the server allows Obsidian's origin. Code written against the stream works either way.

## `createRequestUrlFetch`

Many SDKs (OpenAI, Anthropic, LangChain, OAuth clients) take a custom `fetch`. `createRequestUrlFetch` returns one built on `requestUrl`, so the SDK's requests skip CORS. Like `fetch`, it resolves with an error status rather than rejecting, honours the request's `signal`, and takes a `Request` or a `URL` as well as a string.

<!-- snippet-check: context declare class ApiClient { public constructor(options: { fetch: typeof fetch }); } -->

```ts
import { createRequestUrlFetch } from '@mnaoumov/obsidian-lib/request-url';

const client = new ApiClient({
  fetch: createRequestUrlFetch({ shouldStream: true, timeoutInMilliseconds: 60_000 })
});
```

`shouldStream: true` builds each response on `requestUrlStream`, which an SDK that streams its answers needs; leave it off to buffer each response through `requestUrlEx`. `timeoutInMilliseconds` applies to every request, on top of the request's own signal, and `shouldTryFetchFirst` works as described below.

## Cancel a request for real

An abort or a timeout always rejects your promise at once. Whether the request itself stops, so that the server can stop working on it, depends on what carries it:

| Helper | Desktop | Mobile |
| --- | --- | --- |
| `requestUrlEx` | runs on | runs on |
| `requestUrlEx` with `shouldTryFetchFirst` | stops, if the server allows the origin | stops, if the server allows the origin |
| `requestUrlStream` | stops | runs on |
| `requestUrlStream` with `shouldTryFetchFirst` | stops | stops, if the server allows the origin |

`createRequestUrlFetch` follows the `requestUrlStream` rows with `shouldStream: true`, and the `requestUrlEx` rows without it.

`shouldTryFetchFirst: true` sends the request through the web view's own `fetch`, and through `requestUrl` only when `fetch` fails. It suits a server you or the user control, such as a model running on the local network:

```ts
import { requestUrlStream } from '@mnaoumov/obsidian-lib/request-url';

const abortController = new AbortController();

const response = await requestUrlStream({
  abortSignal: abortController.signal,
  body: JSON.stringify({ model: 'my-model', prompt: 'Hello' }),
  contentType: 'application/json',
  method: 'POST',
  shouldTryFetchFirst: true,
  url: 'http://192.168.1.10:11434/api/generate'
});

// Closes the connection.
abortController.abort();
```

The server has to allow Obsidian's origin through CORS. The origin is `app://obsidian.md` on desktop and `http://localhost` on Android, both read from the `Origin` header a test server received. On iOS, Obsidian's own scripts load from `capacitor://localhost`, so expect that origin there, but it was not measured: log `window.location.origin` on the device to be sure. Ollama allows the first two by default, and takes more in its `OLLAMA_ORIGINS` environment variable (read from its source in December 2026). LM Studio refuses every origin until its "Enable CORS" switch is on (its documentation, same month).

It is off by default because it has a price:

- `fetch` does not say why it failed, so every failure is tried again through `requestUrl`. Against a server that does not allow the origin, each request costs one more round trip.
- A `POST` that a browser sends without asking the server first (a form, plain text, or no content type) skips `fetch`, because the server could act on it before `fetch` fails, and the second try would repeat it. Send JSON with `contentType: 'application/json'` to have it tried through `fetch`.
- Any other request can still arrive twice if the connection breaks before the response starts.
- `fetch` hides response headers that the server does not list in `Access-Control-Expose-Headers`, and ignores request headers a web page may not set, such as `User-Agent`.

When the server does not allow the origin and the request has to go through `requestUrl`, nothing on the client can stop it. Call the server's own cancel endpoint if it has one, or ask for less work per request, for example a limit on the tokens a model generates. A short `timeoutInMilliseconds` frees your plugin, not the server.
