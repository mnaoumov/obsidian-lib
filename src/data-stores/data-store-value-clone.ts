/**
 * @file
 *
 * Copies data-store operations and values, which are JSON data by contract, without `structuredClone`.
 *
 * Another plugin can replace the realm's `structuredClone`: Map View 6.1.4 bundles the `core-js`
 * `web.structured-clone` polyfill, which installs itself over the native function for the whole app and reads as
 * `[native code]`. Measured in a vault on 2026-12-10, it cloned 200,000 small objects in 1,128 ms against 68 ms for a
 * native one, and a shared data store paid it on every load, persist and read. A recursive copy of plain objects and
 * arrays needs no global at all, and is faster than even the native function for this shape (Node 26, 200,000
 * operations: 119-196 ms against 416-518 ms).
 */

/**
 * Copies a data-store value or operation so nothing handed out shares an object with a replica.
 *
 * Plain objects and arrays are copied recursively and primitives are returned as they are. Anything else, which the
 * JSON wire format never produces, is handed to the realm's `structuredClone`, so its meaning is unchanged.
 *
 * @typeParam T - The value type.
 * @param value - A JSON-compatible value, or an operation holding one.
 * @returns A detached copy.
 */
export function cloneDataStoreValue<T>(value: T): T {
  return cloneValue(value) as T;
}

function cloneValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => cloneValue(item));
  }
  if (Object.prototype.toString.call(value) !== '[object Object]' || !isPlainPrototype(value)) {
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- realm-independent, and the main window outlives every popout
    return window.structuredClone(value);
  }
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = cloneValue(item);
  }
  return copy;
}

function isPlainPrototype(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as null | object;
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
