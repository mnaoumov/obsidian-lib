/**
 * @file
 *
 * Typed helpers for subscribing to an Obsidian {@link Events} source. They derive the valid event names and their
 * callback argument types from the source's overloaded `on` method (via {@link ExtractEventMap}), so the event
 * name and handler are fully autocompleted. {@link subscribeEvent} returns the raw {@link EventRef} (parity with
 * {@link Events.on}); {@link subscribeOnceEvent} is the `once` that {@link Events} lacks;
 * {@link subscribeDisposableEvent} returns a {@link DisposableEx} that unregisters it; {@link toAsyncEventSource}
 * presents an {@link Events} source as an {@link AsyncEventSource}; {@link waitForEvent} resolves on the next
 * occurrence on either kind of source and unregisters itself.
 */

import type {
  AsyncEventRef,
  AsyncEvents,
  AsyncEventsBase,
  AsyncEventSource,
  CallbackArguments,
  GenericAsyncEventSource
} from '@mnaoumov/typescript-lib/async-events';
import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { GenericFunction } from '@mnaoumov/typescript-lib/function';
import type {
  ExtractEventMap,
  StringKeys
} from '@mnaoumov/typescript-lib/type';
import type {
  EventRef,
  Events
} from 'obsidian';
import type { Promisable } from 'type-fest';

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { DisposableBase } from '@mnaoumov/typescript-lib/disposable';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';

/**
 * The event map of an Obsidian {@link Events} source, as an {@link AsyncEventSource} event map: each event name the
 * source's `on` overloads declare, mapped to its argument tuple.
 *
 * @typeParam Source - The {@link Events} source type.
 */
export type EventsAsyncEventMap<Source extends Events> = {
  [EventName in EventNameOf<Source>]: EventArgumentsOf<Source, EventName>;
};

/**
 * Parameters for {@link subscribeDisposableEvent}. Same shape as {@link SubscribeEventParams}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name, constrained to the source's known events.
 */
export type SubscribeDisposableEventParams<Source extends Events, EventName extends EventNameOf<Source>> = SubscribeEventParams<
  Source,
  EventName
>;

/**
 * Parameters for {@link subscribeEvent}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name, constrained to the source's known events.
 */
export interface SubscribeEventParams<Source extends Events, EventName extends EventNameOf<Source>> {
  /**
   * The event callback. Its argument types are inferred from {@link SubscribeEventParams.name}.
   */
  readonly callback: EventCallbackOf<Source, EventName>;

  /**
   * The event source to subscribe on.
   */
  readonly events: Source;

  /**
   * The event name to subscribe to.
   */
  readonly name: EventName;

  /**
   * The context passed as `this` to the callback.
   */
  readonly thisArgument?: unknown;
}

/**
 * Parameters for {@link subscribeOnceEvent}. Same shape as {@link SubscribeEventParams}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name, constrained to the source's known events.
 */
export type SubscribeOnceEventParams<Source extends Events, EventName extends EventNameOf<Source>> = SubscribeEventParams<Source, EventName>;

/**
 * Parameters for {@link waitForEvent} on an {@link AsyncEventSource}, such as an {@link AsyncEvents} instance or a
 * `PluginBase`.
 *
 * @typeParam Source - The {@link AsyncEventSource} type.
 * @typeParam EventName - The event name, constrained to the source's event map.
 */
export interface WaitForAsyncEventParams<Source extends GenericAsyncEventSource, EventName extends AsyncEventNameOf<Source>> {
  /**
   * Stops the wait: the handler is unregistered and the promise rejects with the signal's reason. Pass
   * `AbortSignal.timeout(ms)` for a bounded wait.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * The event source to wait on.
   */
  readonly asyncEventSource: Source;

  /**
   * The event name to wait for.
   */
  readonly name: EventName;
}

/**
 * Parameters for {@link waitForEvent} on an Obsidian {@link Events} source.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name, constrained to the source's known events.
 */
export interface WaitForEventParams<Source extends Events, EventName extends EventNameOf<Source>> {
  /**
   * Stops the wait: the handler is unregistered and the promise rejects with the signal's reason. Pass
   * `AbortSignal.timeout(ms)` for a bounded wait.
   */
  readonly abortSignal?: AbortSignal;

  /**
   * The event source to wait on.
   */
  readonly events: Source;

  /**
   * The event name to wait for.
   */
  readonly name: EventName;
}

/**
 * The argument tuple of a given event on an {@link AsyncEventSource}.
 *
 * @typeParam Source - The {@link AsyncEventSource} type.
 * @typeParam EventName - The event name.
 */
type AsyncEventArgumentsOf<Source extends GenericAsyncEventSource, EventName extends AsyncEventNameOf<Source>> = AsyncEventMapOf<Source>[EventName] extends infer Arguments extends unknown[] ? Arguments
  : never;

/**
 * The event map of an {@link AsyncEventSource}. An {@link EventsAsyncEventSource}, an {@link AsyncEvents} instance and an
 * {@link AsyncEventsBase} subclass are matched by their class first, because their event map cannot be inferred
 * structurally from their generic methods.
 *
 * @typeParam Source - The {@link AsyncEventSource} type.
 */
type AsyncEventMapOf<Source extends GenericAsyncEventSource> = Source extends EventsAsyncEventSource<infer EventsSource> ? EventsAsyncEventMap<EventsSource>
  : Source extends AsyncEvents<infer EventMap> ? EventMap
  : Source extends AsyncEventsBase<infer EventMap> ? EventMap
  : Source extends AsyncEventSource<infer EventMap> ? EventMap
  : never;

/**
 * The union of event names of an {@link AsyncEventSource}.
 *
 * @typeParam Source - The {@link AsyncEventSource} type.
 */
type AsyncEventNameOf<Source extends GenericAsyncEventSource> = keyof AsyncEventMapOf<Source> & string;

/**
 * The argument tuple of a given event on a {@link Events} source, inferred from {@link ExtractEventMap}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 */
type EventArgumentsOf<Source extends Events, EventName extends EventNameOf<Source>> = ExtractEventMap<Source>[EventName] extends infer Arguments extends unknown[] ? Arguments
  : never;

/**
 * The callback type for a given event on a {@link Events} source, with its argument tuple inferred from
 * {@link ExtractEventMap}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 */
type EventCallbackOf<Source extends Events, EventName extends EventNameOf<Source>> = ExtractEventMap<Source>[EventName] extends infer Arguments extends unknown[] ? (...$arguments: Arguments) => unknown
  : never;

/**
 * The union of known event names for a {@link Events} source, derived from its `on` overloads.
 *
 * @typeParam Source - The {@link Events} source type.
 */
type EventNameOf<Source extends Events> = keyof ExtractEventMap<Source> & string;

interface EventsAsyncEventSourceSubscribeParams {
  readonly callback: AsyncEventRef['callback'];
  readonly isOnce: boolean;
  readonly name: string;
  readonly thisArgument: unknown;
}

interface WaitForAsyncEventImplementationParams {
  readonly abortSignal?: AbortSignal | undefined;
  readonly asyncEventSource: GenericAsyncEventSource;
  readonly name: string;
}

type WaitForEventImplementationParams = WaitForAsyncEventImplementationParams | WaitForEventsImplementationParams;

interface WaitForEventsImplementationParams {
  readonly abortSignal?: AbortSignal | undefined;
  readonly events: Events;
  readonly name: string;
}

/**
 * A {@link DisposableEx} that unregisters an Obsidian {@link EventRef} on dispose, via the event source exposed on
 * the ref itself (`eventRef.e`).
 */
export class EventRefDisposable extends DisposableBase {
  /**
   * Creates a disposable wrapping an existing {@link EventRef}.
   *
   * @param eventRef - The event reference to unregister on dispose.
   */
  public constructor(private readonly eventRef: EventRef) {
    super();
  }

  /**
   * Unregisters the event via the source stored on the ref (`eventRef.e.offref`).
   */
  protected override performDispose(): void {
    this.eventRef.e.offref(this.eventRef);
  }
}

/**
 * An {@link AsyncEventSource} over an Obsidian {@link Events} source, so code written for {@link AsyncEvents} (for
 * example {@link waitForEvent} or `subscribeAsyncDisposableEvent`) takes an Obsidian source too. Create it with
 * {@link toAsyncEventSource}.
 *
 * The source still triggers synchronously, so nothing awaits an async listener: its rejection, and a synchronous
 * throw, are reported through `invokeAsyncSafely`, never left as an unhandled rejection. A listener is unregistered
 * through this adapter ({@link EventsAsyncEventSource.off}, {@link EventsAsyncEventSource.offref}, or disposing an
 * `AsyncEventRefDisposable` of its ref), not through the wrapped source.
 *
 * @typeParam Source - The {@link Events} source type.
 */
export class EventsAsyncEventSource<Source extends Events> implements AsyncEventSource<EventsAsyncEventMap<Source>> {
  private readonly eventRefs = new Map<AsyncEventRef, EventRef>();

  /**
   * Creates the adapter.
   *
   * @param events - The Obsidian event source to adapt.
   */
  public constructor(public readonly events: Source) {}

  /**
   * Removes every listener registered through this adapter with the given name and callback.
   *
   * @typeParam EventName - The name of the event.
   * @typeParam Arguments - The arguments of the event.
   * @param name - The name of the event.
   * @param callback - The callback to remove.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- We need to use the dummy parameter to get type inference.
  public off<EventName extends StringKeys<EventsAsyncEventMap<Source>>, Arguments extends CallbackArguments<EventsAsyncEventMap<Source>, EventName>>(
    name: EventName,
    callback: (...$arguments: Arguments) => Promisable<void>
  ): void {
    for (const asyncEventRef of this.eventRefs.keys()) {
      if (asyncEventRef.name === name && asyncEventRef.callback === callback) {
        this.offref(asyncEventRef);
      }
    }
  }

  /**
   * Removes a listener by reference. A reference this adapter did not create, or one already removed, is ignored.
   *
   * @param asyncEventRef - The reference to remove.
   */
  public offref(asyncEventRef: AsyncEventRef): void {
    const eventRef = this.eventRefs.get(asyncEventRef);
    if (!eventRef) {
      return;
    }
    this.eventRefs.delete(asyncEventRef);
    this.events.offref(eventRef);
  }

  /**
   * Adds a listener.
   *
   * @typeParam EventName - The name of the event.
   * @typeParam Arguments - The arguments of the event.
   * @param name - The name of the event.
   * @param callback - The callback to call when the event is triggered.
   * @param thisArgument - The context passed as `this` to the `callback`.
   * @returns A reference to the listener, whose `asyncEventSource` is this adapter.
   *
   * @remarks Not refactored to parameter-object pattern, to keep the parity with {@link obsidian#Events#on}.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- We need to use the dummy parameter to get type inference.
  public on<EventName extends StringKeys<EventsAsyncEventMap<Source>>, Arguments extends CallbackArguments<EventsAsyncEventMap<Source>, EventName>>(
    name: EventName,
    callback: (...$arguments: Arguments) => Promisable<void>,
    thisArgument?: unknown
  ): AsyncEventRef {
    return this.subscribe({ callback: castTo<AsyncEventRef['callback']>(callback), isOnce: false, name, thisArgument });
  }

  /**
   * Adds a listener that is removed before its first call.
   *
   * @typeParam EventName - The name of the event.
   * @typeParam Arguments - The arguments of the event.
   * @param name - The name of the event.
   * @param callback - The callback to call when the event is triggered.
   * @param thisArgument - The context passed as `this` to the `callback`.
   * @returns A reference to the listener, whose `asyncEventSource` is this adapter.
   *
   * @remarks Not refactored to parameter-object pattern, to keep the parity with {@link obsidian#Events#on}.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- We need to use the dummy parameter to get type inference.
  public once<EventName extends StringKeys<EventsAsyncEventMap<Source>>, Arguments extends CallbackArguments<EventsAsyncEventMap<Source>, EventName>>(
    name: EventName,
    callback: (...$arguments: Arguments) => Promisable<void>,
    thisArgument?: unknown
  ): AsyncEventRef {
    return this.subscribe({ callback: castTo<AsyncEventRef['callback']>(callback), isOnce: true, name, thisArgument });
  }

  private subscribe(params: EventsAsyncEventSourceSubscribeParams): AsyncEventRef {
    const {
      callback,
      isOnce,
      name,
      thisArgument
    } = params;
    const asyncEventRef: AsyncEventRef = {
      asyncEventSource: this,
      callback,
      name,
      thisArgument
    };
    // A runtime `name` cannot be one of the source's typed names, so the params are cast to the untyped shape.
    const subscribeParams = castTo<SubscribeEventParams<Events, never>>({
      callback: (...$arguments: unknown[]): void => {
        if (isOnce) {
          this.eventRefs.delete(asyncEventRef);
        }
        invokeAsyncSafely(() => callback.call(thisArgument, ...$arguments));
      },
      events: this.events,
      name
    });
    this.eventRefs.set(asyncEventRef, isOnce ? subscribeOnceEvent(subscribeParams) : subscribeEvent(subscribeParams));
    return asyncEventRef;
  }
}

/**
 * Subscribes to an event on an {@link Events} source and returns a {@link DisposableEx} that unregisters it on
 * dispose. Typed wrapper over {@link Events.on}: the event name and callback arguments are autocompleted from the
 * source's overloads.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 * @param params - The subscription parameters.
 * @returns A {@link DisposableEx} that unregisters the handler when disposed.
 */
export function subscribeDisposableEvent<Source extends Events, EventName extends EventNameOf<Source>>(
  params: SubscribeDisposableEventParams<Source, EventName>
): DisposableEx {
  return new EventRefDisposable(subscribeEvent(params));
}

/**
 * Subscribes to an event on an {@link Events} source and returns the raw {@link EventRef} (parity with
 * {@link Events.on}). Typed wrapper: the event name and callback arguments are autocompleted from the source's
 * overloads.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 * @param params - The subscription parameters.
 * @returns The {@link EventRef} for the registered handler.
 */
export function subscribeEvent<Source extends Events, EventName extends EventNameOf<Source>>(
  params: SubscribeEventParams<Source, EventName>
): EventRef {
  // A generic `name` cannot select one of `on`'s specific overloads, so the call resolves against the base
  // `on(name: string, callback, ctx?)` signature — the callback is cast to that signature's parameter type.
  return params.events.on(params.name, castTo<GenericFunction<unknown[]>>(params.callback), params.thisArgument);
}

/**
 * Subscribes to the next occurrence of an event on an {@link Events} source: the handler unregisters itself before
 * the callback runs. This is the `once` that {@link Events} lacks (it has `on`, `off`, `offref`, `trigger` and
 * `tryTrigger` only). The returned {@link EventRef} unregisters the handler before it fired, through
 * {@link Events.offref} or an {@link EventRefDisposable}.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 * @param params - The subscription parameters.
 * @returns The {@link EventRef} for the registered handler.
 */
export function subscribeOnceEvent<Source extends Events, EventName extends EventNameOf<Source>>(
  params: SubscribeOnceEventParams<Source, EventName>
): EventRef {
  const {
    callback,
    events,
    name,
    thisArgument
  } = params;
  const eventRef = subscribeEvent({
    callback: castTo<EventCallbackOf<Source, EventName>>((...$arguments: unknown[]): unknown => {
      events.offref(eventRef);
      return castTo<GenericFunction<unknown[]>>(callback).call(thisArgument, ...$arguments);
    }),
    events,
    name
  });
  return eventRef;
}

/**
 * Presents an Obsidian {@link Events} source as an {@link AsyncEventSource}, typed from its `on` overloads. See
 * {@link EventsAsyncEventSource} for what is and is not carried over.
 *
 * @typeParam Source - The {@link Events} source type.
 * @param events - The Obsidian event source.
 * @returns The adapter.
 */
export function toAsyncEventSource<Source extends Events>(events: Source): EventsAsyncEventSource<Source> {
  return new EventsAsyncEventSource(events);
}

/**
 * Waits for the next occurrence of an event on an Obsidian {@link Events} source, then unregisters the handler.
 *
 * Resolves with the event's arguments as a tuple, typed from the source's `on` overloads. Rejects with the
 * signal's reason when {@link WaitForEventParams.abortSignal} aborts, before or during the wait, and unregisters the
 * handler then too, so an event that never fires leaves nothing registered.
 *
 * An event that already happened is not seen: a helper subscribing now cannot know it. Check the state the event
 * announces first (for example `metadataCache.initialized` before waiting for `finished`), and wait only when it
 * does not hold yet.
 *
 * @typeParam Source - The {@link Events} source type.
 * @typeParam EventName - The event name.
 * @param params - The wait parameters.
 * @returns A {@link Promise} that resolves with the event's arguments.
 */
export function waitForEvent<Source extends Events, EventName extends EventNameOf<Source>>(
  params: WaitForEventParams<Source, EventName>
): Promise<EventArgumentsOf<Source, EventName>>;
/**
 * Waits for the next occurrence of an event on an {@link AsyncEventSource} (an {@link AsyncEvents} instance, a
 * `PluginBase`, a settings component), then unregisters the handler. The same contract as the Obsidian overload:
 * resolves with the event's arguments, rejects with the abort signal's reason, and unregisters on either ending.
 *
 * The wait goes through the source's own `once`, so an aborted wait is only as clean as that `once`'s `offref`:
 * `AsyncEvents` from `@mnaoumov/typescript-lib` 4.1.0 keeps an internal cleanup listener until the event next fires.
 *
 * @typeParam Source - The {@link AsyncEventSource} type.
 * @typeParam EventName - The event name.
 * @param params - The wait parameters.
 * @returns A {@link Promise} that resolves with the event's arguments.
 */
export function waitForEvent<Source extends GenericAsyncEventSource, EventName extends AsyncEventNameOf<Source>>(
  params: WaitForAsyncEventParams<Source, EventName>
): Promise<AsyncEventArgumentsOf<Source, EventName>>;
/**
 * Waits through the source's own `once`: an Obsidian source goes through {@link toAsyncEventSource}, whose `once`
 * unregisters the handler before it runs. An abort unregisters the `once` ref with `offref`.
 *
 * @param params - The wait parameters.
 * @returns A {@link Promise} that resolves with the event's arguments.
 */
export async function waitForEvent(
  // eslint-disable-next-line typescript-dev-toolkit/params-options-name-match -- The implementation signature takes either overload's params; `WaitForEventParams` is the Obsidian overload's own.
  params: WaitForEventImplementationParams
): Promise<unknown[]> {
  const { abortSignal, name } = params;
  abortSignal?.throwIfAborted();
  const asyncEventSource = castTo<AsyncEventSource>('asyncEventSource' in params ? params.asyncEventSource : toAsyncEventSource(params.events));

  return await new Promise<unknown[]>((resolve, reject) => {
    const asyncEventRef = asyncEventSource.once(name, (...$arguments: unknown[]) => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve($arguments);
    });

    abortSignal?.addEventListener('abort', onAbort, { once: true });

    function onAbort(): void {
      asyncEventSource.offref(asyncEventRef);
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- The signal's reason is passed on as given, as `throwIfAborted` does above.
      reject(abortSignal?.reason);
    }
  });
}
