/**
 * @file
 *
 * Typed helpers for subscribing to an Obsidian {@link Events} source. Both derive the valid event names and their
 * callback argument types from the source's overloaded `on` method (via {@link ExtractEventMap}), so the event
 * name and handler are fully autocompleted. {@link subscribeEvent} returns the raw {@link EventRef} (parity with
 * {@link Events.on}); {@link subscribeDisposableEvent} returns a {@link DisposableEx} that unregisters it;
 * {@link waitForEvent} resolves on the next occurrence and unregisters itself.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { GenericFunction } from '@mnaoumov/typescript-lib/function';
import type { ExtractEventMap } from '@mnaoumov/typescript-lib/type';
import type {
  EventRef,
  Events
} from 'obsidian';

import { DisposableBase } from '@mnaoumov/typescript-lib/disposable';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';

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
 * Parameters for {@link waitForEvent}.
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
 * Waits for the next occurrence of an event on an {@link Events} source, then unregisters the handler.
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
export async function waitForEvent<Source extends Events, EventName extends EventNameOf<Source>>(
  params: WaitForEventParams<Source, EventName>
): Promise<EventArgumentsOf<Source, EventName>> {
  const { abortSignal, events, name } = params;
  abortSignal?.throwIfAborted();

  return await new Promise<EventArgumentsOf<Source, EventName>>((resolve, reject) => {
    const eventRef = subscribeEvent({
      callback: castTo<EventCallbackOf<Source, EventName>>((...$arguments: unknown[]) => {
        cleanup();
        resolve(castTo<EventArgumentsOf<Source, EventName>>($arguments));
      }),
      events,
      name
    });

    abortSignal?.addEventListener('abort', onAbort, { once: true });

    function cleanup(): void {
      events.offref(eventRef);
      abortSignal?.removeEventListener('abort', onAbort);
    }

    function onAbort(): void {
      cleanup();
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- The signal's reason is passed on as given, as `throwIfAborted` does above.
      reject(abortSignal?.reason);
    }
  });
}
