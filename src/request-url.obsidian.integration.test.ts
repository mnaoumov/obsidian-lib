/**
 * @file
 *
 * Integration tests for {@link requestUrlEx}, {@link requestUrlStream} and {@link createRequestUrlFetch} against a
 * live Obsidian instance and a local HTTP server.
 *
 * The unit tests replace Obsidian's `requestUrl` and run Node's stream classes. What only a real renderer shows is
 * that Obsidian's own `requestUrl` carries the encoded multipart body and the derived content type, that the
 * desktop stream reaches `node:http` from the renderer, and that the stream it returns is one Chromium's own
 * `Response` accepts.
 *
 * The `shouldTryFetchFirst` cases watch the server side: whether an abort closed the connection, which origin the web
 * view sent, and how many times a request arrived. They also pin the premise, that an aborted `requestUrl` runs on.
 * This file runs on the Android emulator too, which reaches this machine's loopback through `10.0.2.2`.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type {
  Server,
  ServerResponse
} from 'node:http';
import type { AddressInfo } from 'node:net';

import { createServer } from 'node:http';
import { setTimeout } from 'node:timers';
import { setTimeout as sleep } from 'node:timers/promises';
import { evalInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi
} from 'vitest';

const HTTP_NOT_FOUND = 404;
const HTTP_NO_CONTENT = 204;
const STREAM_CHUNK_DELAY_IN_MILLISECONDS = 300;
const ABORT_DELAY_IN_MILLISECONDS = 500;
const RUNS_ON_DELAY_IN_MILLISECONDS = 1500;
const CLOSE_TIMEOUT_IN_MILLISECONDS = 5000;
const CORS_PREFIX = '/cors';
const DESKTOP_ORIGIN = 'app://obsidian.md';
const ANDROID_ORIGIN = 'http://localhost';

interface EchoedRequest {
  readonly body: string;
  readonly contentType: string;
  readonly method: string;
}

interface FetchProbe {
  readonly bufferedJson: unknown;
  readonly isNotFoundOk: boolean;
  readonly streamedText: string;
}

interface ReceivedRequest {
  readonly method: string;
  readonly origin: string | undefined;
  readonly response: ServerResponse;
  readonly url: string;
}

interface RequestUrlFailure {
  readonly isRequestUrlError: boolean;
  readonly status: number;
  readonly text: string;
}

let server: Server;
let baseUrl: string;
let isDesktopApp: boolean;
let gatedResponse: ServerResponse | undefined;
const receivedRequests: ReceivedRequest[] = [];

function getClosedByClientStates(url: string): boolean[] {
  return getReceivedRequests(url).map((receivedRequest) => receivedRequest.response.closed && !receivedRequest.response.writableFinished);
}

function getReceivedRequests(url: string): ReceivedRequest[] {
  return receivedRequests.filter((receivedRequest) => receivedRequest.url === url);
}

async function requestAndTimeout(url: string, shouldTryFetchFirst: boolean): Promise<string> {
  return await evalInObsidian({
    async callback({ delayInMilliseconds, lib: { requestUrlEx }, requestedUrl, shouldTry }): Promise<string> {
      try {
        await requestUrlEx({ shouldTryFetchFirst: shouldTry, timeoutInMilliseconds: delayInMilliseconds, url: requestedUrl });
        return 'resolved';
      } catch (error) {
        return (error as Error).name;
      }
    },
    input: { delayInMilliseconds: ABORT_DELAY_IN_MILLISECONDS, requestedUrl: url, shouldTry: shouldTryFetchFirst }
  });
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const receivedRequest: ReceivedRequest = {
      method: String(request.method),
      origin: request.headers.origin,
      response,
      url: String(request.url)
    };
    receivedRequests.push(receivedRequest);
    const isCorsAllowed = receivedRequest.url.startsWith(CORS_PREFIX);
    if (isCorsAllowed) {
      response.setHeader('Access-Control-Allow-Origin', request.headers.origin ?? '*');
      response.setHeader('Access-Control-Allow-Headers', 'content-type');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(HTTP_NO_CONTENT);
      response.end();
      return;
    }
    const path = (isCorsAllowed ? receivedRequest.url.slice(CORS_PREFIX.length) : receivedRequest.url).replace(/\?.*$/, '');
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on('end', () => {
      switch (path) {
        case '/echo': {
          const echoedRequest: EchoedRequest = {
            body: Buffer.concat(chunks).toString('utf-8'),
            contentType: request.headers['content-type'] ?? '',
            method: String(request.method)
          };
          response.writeHead(200, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify(echoedRequest));
          break;
        }
        case '/endless': {
          response.writeHead(200, { 'Content-Type': 'text/plain' });
          response.write('first ');
          break;
        }
        case '/gated': {
          response.writeHead(200, { 'Content-Type': 'text/plain' });
          response.write('first ');
          gatedResponse = response;
          break;
        }
        case '/hang': {
          // Never answers.
          break;
        }
        case '/open-gate': {
          gatedResponse?.end('second');
          response.end();
          break;
        }
        case '/stream': {
          response.writeHead(200, { 'Content-Type': 'text/plain' });
          response.write('first ');
          setTimeout(() => {
            response.end('second');
          }, STREAM_CHUNK_DELAY_IN_MILLISECONDS);
          break;
        }
        default: {
          response.writeHead(HTTP_NOT_FOUND, { 'Content-Type': 'text/plain' });
          response.end('nothing here');
          break;
        }
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  isDesktopApp = await evalInObsidian({
    callback({ obsidianModule: { Platform } }): boolean {
      return Platform.isDesktopApp;
    }
  });
  baseUrl = `http://${isDesktopApp ? '127.0.0.1' : '10.0.2.2'}:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

describe('requestUrlEx', () => {
  it('should send a FormData body through Obsidian\'s requestUrl as multipart', async () => {
    const echoedRequest = await evalInObsidian({
      async callback({ baseUrl: url, lib: { requestUrlEx } }): Promise<EchoedRequest> {
        const formData = new FormData();
        formData.append('field', 'value');
        formData.append('file', new File(['file content'], 'note.md', { type: 'text/markdown' }));
        const response = await requestUrlEx({ body: formData, method: 'POST', url: `${url}/echo` });
        return response.json as EchoedRequest;
      },
      input: { baseUrl }
    });

    expect(echoedRequest.method).toBe('POST');
    const boundary = /^multipart\/form-data; boundary=(?<boundary>.+)$/.exec(echoedRequest.contentType)?.groups?.['boundary'];
    expect(boundary).toBeDefined();
    expect(echoedRequest.body).toContain('Content-Disposition: form-data; name="field"\r\n\r\nvalue\r\n');
    expect(echoedRequest.body).toContain('filename="note.md"\r\nContent-Type: text/markdown\r\n\r\nfile content\r\n');
    expect(echoedRequest.body.endsWith(`--${String(boundary)}--\r\n`)).toBe(true);
  });

  it('should throw a RequestUrlError carrying the status and the body', async () => {
    const failure = await evalInObsidian({
      async callback({ baseUrl: url, lib: { RequestUrlError, requestUrlEx } }): Promise<null | RequestUrlFailure> {
        try {
          await requestUrlEx({ url: `${url}/missing` });
          return null;
        } catch (error) {
          const requestUrlError = error as InstanceType<typeof RequestUrlError>;
          return { isRequestUrlError: error instanceof RequestUrlError, status: requestUrlError.status, text: requestUrlError.text };
        }
      },
      input: { baseUrl }
    });

    expect(failure).toStrictEqual({ isRequestUrlError: true, status: HTTP_NOT_FOUND, text: 'nothing here' });
  });

  it('should time out a request that never answers', async () => {
    const errorName = await evalInObsidian({
      async callback({ baseUrl: url, lib: { requestUrlEx } }): Promise<string> {
        try {
          await requestUrlEx({ timeoutInMilliseconds: 500, url: `${url}/hang` });
          return 'resolved';
        } catch (error) {
          return (error as Error).name;
        }
      },
      input: { baseUrl }
    });

    expect(errorName).toBe('TimeoutError');
  });
});

describe('requestUrlStream', () => {
  it('should deliver the body in the chunks the server sent on desktop, and in one chunk on mobile', async () => {
    const chunks = await evalInObsidian({
      async callback({ baseUrl: url, lib: { requestUrlStream } }): Promise<string[]> {
        const response = await requestUrlStream({ url: `${url}/stream` });
        const reader = response.body.getReader();
        const textDecoder = new TextDecoder();
        const texts: string[] = [];
        for (;;) {
          const result = await reader.read();
          if (result.done) {
            return texts;
          }
          texts.push(textDecoder.decode(result.value));
        }
      },
      input: { baseUrl }
    });

    expect(chunks).toStrictEqual(isDesktopApp ? ['first ', 'second'] : ['first second']);
  });

  it('should stream on every platform through fetch, where the server allows the origin', async () => {
    // The server sends the second chunk only once the first was read, so a buffered body would never arrive.
    const chunks = await evalInObsidian({
      async callback({ baseUrl: url, lib: { requestUrlStream } }): Promise<string[]> {
        const response = await requestUrlStream({ shouldTryFetchFirst: true, timeoutInMilliseconds: 10_000, url: `${url}/cors/gated` });
        const reader = response.body.getReader();
        const textDecoder = new TextDecoder();
        const firstResult = await reader.read();
        await requestUrlStream({ shouldTryFetchFirst: true, url: `${url}/cors/open-gate` });
        const secondResult = await reader.read();
        return [textDecoder.decode(firstResult.value), textDecoder.decode(secondResult.value)];
      },
      input: { baseUrl }
    });

    expect(chunks).toStrictEqual(['first ', 'second']);
  });

  it('should close the connection when a fetch stream is cancelled', async () => {
    await evalInObsidian({
      async callback({ lib: { requestUrlStream }, url }): Promise<void> {
        const response = await requestUrlStream({ shouldTryFetchFirst: true, url });
        const reader = response.body.getReader();
        await reader.read();
        await reader.cancel();
      },
      input: { url: `${baseUrl}/cors/endless` }
    });
    await vi.waitFor(() => {
      expect(getClosedByClientStates('/cors/endless')).toStrictEqual([true]);
    }, CLOSE_TIMEOUT_IN_MILLISECONDS);
  });
});

describe('shouldTryFetchFirst', () => {
  it('should leave an aborted request running without it', async () => {
    const url = '/cors/hang?requestUrl';
    expect(await requestAndTimeout(`${baseUrl}${url}`, false)).toBe('TimeoutError');
    await sleep(RUNS_ON_DELAY_IN_MILLISECONDS);
    expect(getClosedByClientStates(url)).toStrictEqual([false]);
  });

  it('should close the connection of an aborted request, and send the web view\'s origin', async () => {
    const url = '/cors/hang?fetch';
    expect(await requestAndTimeout(`${baseUrl}${url}`, true)).toBe('TimeoutError');
    await vi.waitFor(() => {
      expect(getClosedByClientStates(url)).toStrictEqual([true]);
    }, CLOSE_TIMEOUT_IN_MILLISECONDS);
    expect(getReceivedRequests(url)[0]?.origin).toBe(isDesktopApp ? DESKTOP_ORIGIN : ANDROID_ORIGIN);
  });

  it.each([
    { contentType: 'application/json', isAllowed: true, methods: ['OPTIONS', 'POST'], url: '/cors/echo?json' },
    { contentType: 'application/json', isAllowed: false, methods: ['OPTIONS', 'POST'], url: '/echo?json' },
    { contentType: 'text/plain', isAllowed: false, methods: ['POST'], url: '/echo?text' }
  ])('should deliver a $contentType POST once, CORS allowed: $isAllowed', async ({ contentType, methods, url }) => {
    const echoedRequest = await evalInObsidian({
      async callback({ contentType: type, lib: { requestUrlEx }, url: requestedUrl }): Promise<EchoedRequest> {
        const response = await requestUrlEx({ body: '{"a":1}', contentType: type, method: 'POST', shouldTryFetchFirst: true, url: requestedUrl });
        return response.json as EchoedRequest;
      },
      input: { contentType, url: `${baseUrl}${url}` }
    });
    expect(echoedRequest).toMatchObject({ body: '{"a":1}', method: 'POST' });
    expect(getReceivedRequests(url).map((receivedRequest) => receivedRequest.method)).toStrictEqual(methods);
  });
});

describe('createRequestUrlFetch', () => {
  it('should answer like fetch, buffered and streamed', async () => {
    const result = await evalInObsidian({
      async callback({ baseUrl: url, lib: { createRequestUrlFetch } }): Promise<FetchProbe> {
        const bufferedResponse = await createRequestUrlFetch()(`${url}/echo`, {
          body: JSON.stringify({ a: 1 }),
          headers: { 'Content-Type': 'application/json' },
          method: 'POST'
        });
        const notFoundResponse = await createRequestUrlFetch()(`${url}/missing`);
        const streamedResponse = await createRequestUrlFetch({ shouldStream: true })(`${url}/stream`);
        return {
          bufferedJson: await bufferedResponse.json(),
          isNotFoundOk: notFoundResponse.ok,
          streamedText: await streamedResponse.text()
        };
      },
      input: { baseUrl }
    });

    expect(result).toStrictEqual({
      bufferedJson: { body: '{"a":1}', contentType: 'application/json', method: 'POST' },
      isNotFoundOk: false,
      streamedText: 'first second'
    });
  });
});
