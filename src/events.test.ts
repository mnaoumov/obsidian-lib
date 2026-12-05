/**
 * @file
 *
 * Tests for {@link subscribeEvent}, {@link subscribeDisposableEvent}, {@link waitForEvent}, and {@link EventRefDisposable}.
 */

import type {
  EventRef as EventReferenceOriginal,
  Events as EventsOriginal
} from 'obsidian';

import { dispose } from '@mnaoumov/typescript-lib/disposable';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  EventRefDisposable as EventReferenceDisposable,
  subscribeDisposableEvent,
  subscribeEvent,
  waitForEvent
} from './events.ts';

interface Mocks {
  readonly eventRef: EventReferenceOriginal;
  readonly offref: ReturnType<typeof vi.fn>;
  readonly on: ReturnType<typeof vi.fn>;
  readonly source: TestEventSource;
}

// A minimal typed event source: extends the base `Events` (one `on` overload) plus one concrete overload — small
// enough to avoid the deep-instantiation limit that the real `Workspace` (27 overloads) would hit.
interface TestEventSource extends EventsOriginal {
  readonly on: (name: 'my-event', callback: (value: number) => void) => EventReferenceOriginal;
}

function createMocks(): Mocks {
  const offref = vi.fn();
  const events = strictProxy<EventsOriginal>({ offref });
  // eslint-disable-next-line unicorn/name-replacements -- `e` is declared by `@obsidian-typings/obsidian-public-1.13.4`; renaming it here would not match the API.
  const eventRef = strictProxy<EventReferenceOriginal>({ e: events });
  const on = vi.fn(() => eventRef);
  const source = strictProxy<TestEventSource>({ on });
  return {
    eventRef,
    offref,
    on,
    source
  };
}

describe('subscribeEvent', () => {
  it('should register the handler via events.on and return the EventRef', () => {
    const {
      eventRef,
      on,
      source
    } = createMocks();
    const callback = vi.fn();

    const result = subscribeEvent({
      callback,
      events: source,
      name: 'my-event'
    });

    expect(on).toHaveBeenCalledWith('my-event', expect.any(Function), undefined);
    expect(result).toBe(eventRef);
  });
});

describe('subscribeDisposableEvent', () => {
  it('should return a DisposableEx that offrefs the EventRef on dispose', () => {
    const {
      eventRef,
      offref,
      source
    } = createMocks();
    const callback = vi.fn();

    const disposable = subscribeDisposableEvent({
      callback,
      events: source,
      name: 'my-event'
    });

    expect(offref).not.toHaveBeenCalled();
    disposable.dispose();
    expect(offref).toHaveBeenCalledWith(eventRef);
  });
});

describe('waitForEvent', () => {
  interface WaitMocks {
    readonly eventRef: EventReferenceOriginal;
    readonly fire: (value: number, label: string) => void;
    readonly offref: ReturnType<typeof vi.fn>;
    readonly on: ReturnType<typeof vi.fn>;
    readonly source: WaitEventSource;
  }

  interface WaitEventSource extends EventsOriginal {
    readonly on: (name: 'pair', callback: (value: number, label: string) => void) => EventReferenceOriginal;
  }

  function createWaitMocks(): WaitMocks {
    const eventRef = strictProxy<EventReferenceOriginal>({});
    let registeredCallback: ((value: number, label: string) => void) | undefined;
    const on = vi.fn((_name: string, callback: (value: number, label: string) => void) => {
      registeredCallback = callback;
      return eventRef;
    });
    const offref = vi.fn();
    const source = strictProxy<WaitEventSource>({ offref, on });
    return {
      eventRef,
      fire(value: number, label: string): void {
        registeredCallback?.(value, label);
      },
      offref,
      on,
      source
    };
  }

  it('should resolve with the event arguments and offref the handler', async () => {
    const {
      eventRef,
      fire,
      offref,
      on,
      source
    } = createWaitMocks();

    const promise = waitForEvent({ events: source, name: 'pair' });

    expect(on).toHaveBeenCalledWith('pair', expect.any(Function), undefined);
    expect(offref).not.toHaveBeenCalled();
    fire(42, 'answer');

    const result: [number, string] = await promise;
    expect(result).toEqual([42, 'answer']);
    expect(offref).toHaveBeenCalledTimes(1);
    expect(offref).toHaveBeenCalledWith(eventRef);
  });

  it('should resolve on the first event only', async () => {
    const {
      fire,
      source
    } = createWaitMocks();

    const promise = waitForEvent({ events: source, name: 'pair' });
    fire(1, 'first');
    fire(2, 'second');

    await expect(promise).resolves.toEqual([1, 'first']);
  });

  it('should reject without registering when the signal is already aborted', async () => {
    const {
      on,
      source
    } = createWaitMocks();
    const abortController = new AbortController();
    const reason = new Error('stopped');
    abortController.abort(reason);

    await expect(waitForEvent({ abortSignal: abortController.signal, events: source, name: 'pair' })).rejects.toBe(reason);
    expect(on).not.toHaveBeenCalled();
  });

  it('should reject with the reason and offref the handler when aborted during the wait', async () => {
    const {
      eventRef,
      offref,
      source
    } = createWaitMocks();
    const abortController = new AbortController();
    const reason = new Error('stopped');

    const promise = waitForEvent({ abortSignal: abortController.signal, events: source, name: 'pair' });
    abortController.abort(reason);

    await expect(promise).rejects.toBe(reason);
    expect(offref).toHaveBeenCalledTimes(1);
    expect(offref).toHaveBeenCalledWith(eventRef);
  });

  it('should stop listening for the abort once the event fired', async () => {
    const {
      fire,
      offref,
      source
    } = createWaitMocks();
    const abortController = new AbortController();

    const promise = waitForEvent({ abortSignal: abortController.signal, events: source, name: 'pair' });
    fire(7, 'seven');
    await expect(promise).resolves.toEqual([7, 'seven']);

    abortController.abort();
    expect(offref).toHaveBeenCalledTimes(1);
  });
});

describe('EventRefDisposable', () => {
  it('should offref the EventRef once on dispose (idempotent)', () => {
    const {
      eventRef,
      offref
    } = createMocks();
    const disposable = new EventReferenceDisposable(eventRef);

    disposable.dispose();
    disposable.dispose();

    expect(offref).toHaveBeenCalledTimes(1);
    expect(offref).toHaveBeenCalledWith(eventRef);
  });

  it('should offref the EventRef via Symbol.dispose', () => {
    const {
      eventRef,
      offref
    } = createMocks();
    const disposable = new EventReferenceDisposable(eventRef);

    dispose(disposable);

    expect(offref).toHaveBeenCalledWith(eventRef);
  });
});
