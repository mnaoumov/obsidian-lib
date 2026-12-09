/**
 * @file
 *
 * Tests for {@link subscribeEvent}, {@link subscribeOnceEvent}, {@link subscribeDisposableEvent}, {@link toAsyncEventSource},
 * {@link waitForEvent}, and {@link EventRefDisposable}.
 */

import type { AsyncEventRef } from '@mnaoumov/typescript-lib/async-events';
import type {
  EventRef as EventReferenceOriginal,
  Events as EventsOriginal
} from 'obsidian';

import {
  AsyncEventRefDisposable,
  AsyncEvents
} from '@mnaoumov/typescript-lib/async-events';
import { dispose } from '@mnaoumov/typescript-lib/disposable';
import {
  registerAsyncErrorEventHandler,
  startAsyncErrorIgnoreContext
} from '@mnaoumov/typescript-lib/error';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { Events } from 'obsidian';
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
  subscribeOnceEvent,
  toAsyncEventSource,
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

describe('subscribeOnceEvent', () => {
  it('should call the callback on the first event only, with its this argument, and unregister itself first', () => {
    const events = new Events();
    const context = { label: 'context' };
    const calls: unknown[][] = [];
    const callback = vi.fn(function callbackWithThis(this: unknown, ...$arguments: unknown[]) {
      calls.push([this, ...$arguments]);
    });

    subscribeOnceEvent({
      callback,
      events: castTo<TestEventSource>(events),
      name: 'my-event',
      thisArgument: context
    });
    events.trigger('my-event', 1);
    events.trigger('my-event', 2);

    expect(calls).toEqual([[context, 1]]);
  });

  it('should not call the callback when unregistered through the returned ref before the event', () => {
    const events = new Events();
    const callback = vi.fn();

    const eventRef = subscribeOnceEvent({ callback, events: castTo<TestEventSource>(events), name: 'my-event' });
    events.offref(eventRef);
    events.trigger('my-event', 1);

    expect(callback).not.toHaveBeenCalled();
  });
});

describe('EventsAsyncEventSource', () => {
  it('should forward every event to an on listener with its this argument, and expose itself on the ref', () => {
    const events = new Events();
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));
    const context = { label: 'context' };
    const calls: unknown[][] = [];

    const asyncEventRef = asyncEventSource.on('my-event', function callbackWithThis(this: unknown, value: number) {
      calls.push([this, value]);
    }, context);
    events.trigger('my-event', 1);
    events.trigger('my-event', 2);

    expect(calls).toEqual([[context, 1], [context, 2]]);
    expect(asyncEventRef.asyncEventSource).toBe(asyncEventSource);
    expect(asyncEventSource.events).toBe(events);
  });

  it('should call a once listener on the first event only', () => {
    const events = new Events();
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));
    const callback = vi.fn();

    asyncEventSource.once('my-event', callback);
    events.trigger('my-event', 1);
    events.trigger('my-event', 2);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(1);
  });

  it('should ignore offref of a once ref after it fired, and of a ref it did not create', () => {
    const events = new Events();
    const offref = vi.spyOn(events, 'offref');
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));

    const asyncEventRef = asyncEventSource.once('my-event', vi.fn());
    events.trigger('my-event', 1);
    offref.mockClear();
    asyncEventSource.offref(asyncEventRef);
    asyncEventSource.offref(castTo<AsyncEventRef>({}));

    expect(offref).not.toHaveBeenCalled();
  });

  it('should unregister through offref, off and an AsyncEventRefDisposable', async () => {
    const events = new Events();
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));
    const byRef = vi.fn();
    const byOff = vi.fn();
    const other = vi.fn();
    const byDisposable = vi.fn();

    const asyncEventRef = asyncEventSource.on('my-event', byRef);
    asyncEventSource.on('my-event', byOff);
    asyncEventSource.once('my-event', byOff);
    asyncEventSource.on('my-event', other);
    const disposable = new AsyncEventRefDisposable(asyncEventSource.on('my-event', byDisposable));

    asyncEventSource.offref(asyncEventRef);
    asyncEventSource.off('my-event', byOff);
    await disposable.asyncDispose();
    events.trigger('my-event', 1);

    expect(byRef).not.toHaveBeenCalled();
    expect(byOff).not.toHaveBeenCalled();
    expect(byDisposable).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledWith(1);
  });

  it('should report a rejecting async listener and a throwing one as async errors, and keep calling the others', async () => {
    using _ = startAsyncErrorIgnoreContext();
    const events = new Events();
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));
    const asyncErrors: unknown[] = [];
    const registration = registerAsyncErrorEventHandler((asyncError) => {
      asyncErrors.push(asyncError);
    });
    const rejection = new Error('rejected');
    const thrown = new Error('thrown');
    const next = vi.fn();

    try {
      asyncEventSource.on('my-event', async () => {
        await noopAsync();
        throw rejection;
      });
      asyncEventSource.on('my-event', () => {
        throw thrown;
      });
      asyncEventSource.on('my-event', next);
      events.trigger('my-event', 1);
      await vi.waitFor(() => {
        expect(asyncErrors).toHaveLength(2);
      });
    } finally {
      registration.dispose();
    }

    expect(next).toHaveBeenCalledWith(1);
    // `invokeAsyncSafely` wraps each error with the call site's stack trace, keeping the original as its cause.
    expect(asyncErrors.map((asyncError) => castTo<Error>(asyncError).cause)).toEqual(expect.arrayContaining([rejection, thrown]));
  });
});

describe('waitForEvent on an AsyncEventSource', () => {
  interface AsyncEventsInternals {
    readonly eventReferencesMap: Map<string, unknown[]>;
  }

  interface AsyncTestEventMap {
    readonly pair: [number, string];
  }

  it('should resolve with the event arguments on the first event, then unregister', async () => {
    const asyncEvents = new AsyncEvents<AsyncTestEventMap>();
    const offref = vi.spyOn(asyncEvents, 'offref');

    const promise = waitForEvent({ asyncEventSource: asyncEvents, name: 'pair' });
    asyncEvents.trigger('pair', 1, 'first');
    asyncEvents.trigger('pair', 2, 'second');

    const result: [number, string] = await promise;
    expect(result).toEqual([1, 'first']);
    expect(offref).toHaveBeenCalled();
  });

  it('should reject without registering when the signal is already aborted', async () => {
    const asyncEvents = new AsyncEvents<AsyncTestEventMap>();
    const once = vi.spyOn(asyncEvents, 'once');
    const abortController = new AbortController();
    const reason = new Error('stopped');
    abortController.abort(reason);

    await expect(waitForEvent({ abortSignal: abortController.signal, asyncEventSource: asyncEvents, name: 'pair' })).rejects.toBe(reason);
    expect(once).not.toHaveBeenCalled();
  });

  it('should reject with the reason and offref the once ref when aborted during the wait', async () => {
    const asyncEvents = new AsyncEvents<AsyncTestEventMap>();
    const once = vi.spyOn(asyncEvents, 'once');
    const offref = vi.spyOn(asyncEvents, 'offref');
    const abortController = new AbortController();
    const reason = new Error('stopped');

    const promise = waitForEvent({ abortSignal: abortController.signal, asyncEventSource: asyncEvents, name: 'pair' });
    abortController.abort(reason);

    await expect(promise).rejects.toBe(reason);
    expect(offref).toHaveBeenCalledWith(once.mock.results[0]?.value);
  });

  it('should leave no listener registered after an aborted wait', async () => {
    const asyncEvents = new AsyncEvents<AsyncTestEventMap>();
    const abortController = new AbortController();

    const promise = waitForEvent({ abortSignal: abortController.signal, asyncEventSource: asyncEvents, name: 'pair' });
    abortController.abort();
    await expect(promise).rejects.toBeDefined();

    const { eventReferencesMap } = castTo<AsyncEventsInternals>(asyncEvents);
    expect(eventReferencesMap.get('pair') ?? []).toHaveLength(0);
  });

  it('should reject with a TimeoutError on an AbortSignal.timeout', async () => {
    const asyncEvents = new AsyncEvents<AsyncTestEventMap>();

    await expect(waitForEvent({ abortSignal: AbortSignal.timeout(1), asyncEventSource: asyncEvents, name: 'pair' })).rejects.toMatchObject({
      name: 'TimeoutError'
    });
  });

  it('should wait on an Obsidian source adapted by toAsyncEventSource', async () => {
    const events = new Events();
    const asyncEventSource = toAsyncEventSource(castTo<TestEventSource>(events));

    const promise = waitForEvent({ asyncEventSource, name: 'my-event' });
    events.trigger('my-event', 5);

    await expect(promise).resolves.toEqual([5]);
  });
});
