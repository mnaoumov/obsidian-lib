/**
 * @file
 *
 * Desktop-only trusted input helpers that drive the real Electron renderer via
 * `webContents.sendInputEvent`, so keystrokes, pointer moves and clicks flow through the same trusted
 * input pipeline a real user produces (unlike untrusted `dispatchEvent`, which CodeMirror, the CSS
 * `:hover` engine and every `e.isTrusted` guard in Obsidian ignore).
 *
 * These are the importable-module twins of the base helpers the `obsidian-integration-testing` harness
 * seeds into the `lib` bag; the two copies are kept behaviorally in sync by hand (see the project
 * `CLAUDE.md`). Desktop-only: they depend on `window.electron`.
 *
 * This is the **desktop arm**. Import it directly only as a deliberate platform commitment; the
 * cross-platform entry point is the {@link ./trusted-input.ts | trusted-input} facade, which dispatches
 * to this module or to {@link ./mobile-trusted-input.ts | mobile-trusted-input} per call.
 */

import type {
  Editor,
  Modifier
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { assertNever } from '@mnaoumov/typescript-lib/type-guards';
import { Platform } from 'obsidian';

/**
 * Parameters for {@link clickElement}.
 */
export interface ClickElementParams {
  /**
   * The mouse button to click with.
   *
   * @default `'left'`
   */
  readonly button?: MouseButton;

  /**
   * The element to click. The pointer is moved to its center, which has to belong to the element: an
   * off-screen one is scrolled into view, and a covered one is refused.
   *
   * The input goes to the window that owns the element (its `ownerDocument.defaultView`), so an element in
   * a popout is driven in that popout with no extra parameter.
   */
  readonly element: HTMLElement;

  /**
   * The modifier keys to hold, using Obsidian's {@link Modifier} names. `'Mod'` resolves per-platform
   * (Cmd on macOS, Ctrl elsewhere).
   *
   * @default `[]`
   */
  readonly modifiers?: readonly Modifier[];
}

/**
 * Parameters for {@link clickMouse}.
 */
export interface ClickMouseParams {
  /**
   * The mouse button to click with.
   *
   * @default `'left'`
   */
  readonly button?: MouseButton;

  /**
   * The modifier keys to hold, using Obsidian's {@link Modifier} names. `'Mod'` resolves per-platform
   * (Cmd on macOS, Ctrl elsewhere).
   *
   * @default `[]`
   */
  readonly modifiers?: readonly Modifier[];

  /**
   * The Obsidian window to click in: the main window or a popout. Pass the window that owns the target,
   * e.g. `leaf.view.containerEl.win` for a popout leaf. Each Obsidian window is its own Electron web
   * contents, so a click sent to one never reaches another, and the coordinates are in the named window's
   * viewport.
   *
   * **On mobile** there are no popouts, so any window but the main one throws.
   *
   * @default the main window (`window`)
   */
  readonly window?: Window;

  /**
   * The x coordinate (web-contents DIP) to click at.
   */
  readonly x: number;

  /**
   * The y coordinate (web-contents DIP) to click at.
   */
  readonly y: number;
}

/**
 * Parameters for {@link hoverElement}.
 */
export interface HoverElementParams {
  /**
   * The element to hover. The pointer is moved to its center.
   *
   * The input goes to the window that owns the element (its `ownerDocument.defaultView`), so an element in
   * a popout is driven in that popout with no extra parameter.
   */
  readonly element: HTMLElement;
}

/**
 * The mouse button a trusted click presses, in Electron's `sendInputEvent` spelling.
 */
export type MouseButton = NonNullable<ElectronMouseInputEvent['button']>;

/**
 * Parameters for {@link moveMouse}.
 */
export interface MoveMouseParams {
  /**
   * The Obsidian window to move the pointer in: the main window or a popout. Each Obsidian window is its
   * own Electron web contents with its own pointer, and the coordinates are in the named window's viewport.
   *
   * Mobile has no pointer to move, so {@link moveMouse} throws there whatever this is.
   *
   * @default the main window (`window`)
   */
  readonly window?: Window;

  /**
   * The x coordinate (web-contents DIP) to move the pointer to.
   */
  readonly x: number;

  /**
   * The y coordinate (web-contents DIP) to move the pointer to.
   */
  readonly y: number;
}

/**
 * Parameters for {@link pressKey}.
 */
export interface PressKeyParams {
  /**
   * The key to press, given as an Electron Accelerator key name — e.g. `'Enter'`, `'Escape'`, `'Tab'`,
   * an arrow key, or a printable character (`'a'`, `'1'`).
   */
  readonly key: string;

  /**
   * The modifier keys to hold, using Obsidian's {@link Modifier} names. `'Mod'` resolves per-platform
   * (Cmd on macOS, Ctrl elsewhere).
   *
   * @default `[]`
   */
  readonly modifiers?: readonly Modifier[];

  /**
   * The Obsidian window to press the key in: the main window or a popout. Pass the window that owns the
   * focused target, e.g. `leaf.view.containerEl.win` for a popout leaf. Each Obsidian window is its own
   * Electron web contents, so the key goes to the DOM-focused element of the window named here, whichever
   * window the OS has focused, and never reaches another window.
   *
   * **On mobile** there are no popouts, so any window but the main one throws.
   *
   * @default the main window (`window`)
   */
  readonly window?: Window;
}

/**
 * Parameters for {@link typeIntoEditor}.
 */
export interface TypeIntoEditorParams {
  /**
   * The editor to type into. It is focused (caret moved to the end of the document) before the keystrokes
   * are injected.
   *
   * The keystrokes go to the window that owns the editor, so an editor in a popout is typed into in that
   * popout with no extra parameter.
   */
  readonly editor: Editor;

  /**
   * The text to type. Each code point is pressed via {@link pressKey}, exactly as a real user typing.
   */
  readonly text: string;
}

/**
 * Parameters for {@link unhoverElement}.
 */
export interface UnhoverElementParams {
  /**
   * The element to move the pointer away from. The pointer is moved to a point just outside its bounding
   * box.
   *
   * The input goes to the window that owns the element (its `ownerDocument.defaultView`), so an element in
   * a popout is driven in that popout with no extra parameter.
   */
  readonly element: HTMLElement;
}

// What a click aimed at an element's center would reach instead of it, and the point it was aimed at.
interface CenterCover {
  readonly hitElement: Element | null;
  readonly x: number;
  readonly y: number;
}

type CurrentWebContents = ReturnType<Window['electron']['remote']['getCurrentWebContents']>;

// The Electron modifier-key names `sendInputEvent` accepts (e.g. 'meta', 'control', 'shift', 'alt').
// The type is derived from the web-contents type so it stays in sync with the Electron typings.
type ElectronModifier = NonNullable<Parameters<CurrentWebContents['sendInputEvent']>[0]['modifiers']>[number];

// The pointer variant of the `sendInputEvent` union, picked out by the coordinates only it carries.
// Derived from the web-contents type so it stays in sync with the Electron typings.
type ElectronMouseInputEvent = Extract<Parameters<CurrentWebContents['sendInputEvent']>[0], PointerCoordinates>;

// The shape that discriminates a pointer `sendInputEvent` payload from a keyboard one.
interface PointerCoordinates {
  readonly x: number;
}

/**
 * Interval (in ms) between polls while waiting for a trusted input event to take effect (the editor
 * document updates, or an element's `:hover` state flips).
 */
const INPUT_POLL_INTERVAL_IN_MILLISECONDS = 50;

/**
 * Maximum time (in ms) to wait for a trusted input event to take effect before giving up (the expected
 * outcome when the input is rejected — e.g. a read-only editor).
 */
const INPUT_TIMEOUT_IN_MILLISECONDS = 5000;

/**
 * Divisor used to find the center of an element's bounding box.
 */
const CENTER_DIVISOR = 2;

/**
 * The `clickCount` a single (non-double) trusted click carries.
 */
const SINGLE_CLICK_COUNT = 1;

/**
 * Clicks the center of an element using **trusted** Electron pointer input.
 *
 * The element-relative counterpart of {@link clickMouse}, mirroring the {@link moveMouse} /
 * {@link hoverElement} split. Use {@link clickMouse} directly when the point to click is **not** the
 * element's center — the markdown editor's margin, for instance, lies inside `cm.scrollDOM` but outside
 * `.cm-sizer`, so no element's center lands on it.
 *
 * A trusted click goes to whatever is on top, so the center is first made sure to be the element's own. A
 * center outside the window's viewport is scrolled into view (`scrollIntoView`, centered); then this waits,
 * for up to 5 s, until the center belongs to the element (or to something inside it) and its box has held
 * across two reads. {@link clickMouse} stays the blind click, for a point meant to be clicked whatever is
 * on top of it.
 *
 * **Must be awaited**, for that wait and because the signature is the same on both platforms: on mobile the
 * injection is a round-trip to the host, since the renderer cannot produce a trusted event itself. The other
 * helpers here share that contract even where nothing needs to wait, so a caller never rewrites its
 * `await`s when it grows a mobile lane.
 *
 * @param params - The element to click, the button to press and any modifiers to hold.
 * @returns A {@link Promise} that resolves once the click has been injected.
 * @throws When the center never became the element's own. The message names what covers it, or says that the
 * element is detached, has no box, stays outside the viewport or keeps moving.
 */
export async function clickElement(params: ClickElementParams): Promise<void> {
  const { button = 'left', element, modifiers = [] } = params;

  // Viewport coords equal web-contents DIP coords for the full-window `BrowserWindow`. The rect is in the
  // viewport of the window that owns the element, so the click goes to that window.
  const targetWindow = getElementWindow(element);
  const rect = await waitForCenterToBeOwn(element, targetWindow);
  await clickMouse({
    button,
    modifiers,
    window: targetWindow,
    x: rect.left + rect.width / CENTER_DIVISOR,
    y: rect.top + rect.height / CENTER_DIVISOR
  });
}

/**
 * Clicks at the given web-contents coordinates using **trusted** Electron pointer input, so Chromium
 * synthesizes a real `click` (or `contextmenu`, for the right button) with `isTrusted === true`.
 *
 * This is what `element.dispatchEvent(new MouseEvent('click'))` cannot do: Obsidian and CodeMirror gate
 * on `isTrusted`, so a dispatched event silently exercises nothing while the test still passes. Obsidian
 * 1.13.7's markdown viewport (margin) menu, for example, opens from
 * `cm.scrollDOM.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented && e.isTrusted && …) })`
 * — a dispatched `contextmenu` never gets past that check.
 *
 * It is the low-level primitive: a single trusted `mouseMove` → `mouseDown` → `mouseUp` at one point,
 * with no waiting for any effect (callers poll their own readiness signal). The leading move is what puts
 * the pointer over the hit-test target before the button goes down. Prefer {@link clickElement} for
 * element-relative clicks.
 *
 * **Must be awaited** — see {@link clickElement}.
 *
 * @param params - The web-contents DIP coordinates to click at, the button to press and any modifiers to
 * hold.
 * @returns A {@link Promise} that resolves once the click has been injected.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- The `async` is the cross-platform contract, not an implementation need: the mobile twin awaits a host round-trip, this one has nothing to await.
export async function clickMouse(params: ClickMouseParams): Promise<void> {
  const { button = 'left', modifiers = [], x, y } = params;

  const electronModifiers = toElectronModifiers(modifiers);
  const roundedX = Math.round(x);
  const roundedY = Math.round(y);
  const webContents = getTargetWebContents(params.window);

  webContents.sendInputEvent({ modifiers: electronModifiers, type: 'mouseMove', x: roundedX, y: roundedY });
  webContents.sendInputEvent({
    button,
    clickCount: SINGLE_CLICK_COUNT,
    modifiers: electronModifiers,
    type: 'mouseDown',
    x: roundedX,
    y: roundedY
  });
  webContents.sendInputEvent({
    button,
    clickCount: SINGLE_CLICK_COUNT,
    modifiers: electronModifiers,
    type: 'mouseUp',
    x: roundedX,
    y: roundedY
  });
}

/**
 * Moves the mouse pointer to the center of an element using **trusted** Electron pointer input, then polls
 * until the element actually matches `:hover`.
 *
 * Because the move is trusted, the real `:hover` state takes effect in the CSS engine — unlike
 * `dispatchEvent(new MouseEvent('mouseover'))`, which is untrusted and never sets `:hover`. It targets the
 * single window's **global** pointer, so only one element is hovered at a time.
 *
 * @param params - The element to hover.
 * @returns A {@link Promise} that resolves once the element matches `:hover`.
 * @throws When the element never matches `:hover`. Resolving quietly there would let a test read an
 * element that is not hovered and pass on whatever its base style happens to be.
 */
export async function hoverElement(params: HoverElementParams): Promise<void> {
  const { element } = params;

  // Viewport coords equal web-contents DIP coords for the full-window `BrowserWindow`.
  const rect = element.getBoundingClientRect();
  await moveMouse({
    window: getElementWindow(element),
    x: rect.left + rect.width / CENTER_DIVISOR,
    y: rect.top + rect.height / CENTER_DIVISOR
  });

  // Poll until the real `:hover` state has actually taken, instead of a fixed settle.
  const startTime = Date.now();
  while (!element.matches(':hover') && Date.now() - startTime < INPUT_TIMEOUT_IN_MILLISECONDS) {
    await sleep(INPUT_POLL_INTERVAL_IN_MILLISECONDS);
  }

  if (!element.matches(':hover')) {
    throw new Error(
      `The pointer was moved to the center of the element, but it never matched \`:hover\` within ${String(INPUT_TIMEOUT_IN_MILLISECONDS)}ms. `
        + 'Most often the center belongs to something on top of the element, or the element moved after its box was read.'
    );
  }
}

/**
 * Moves the mouse pointer to the given web-contents coordinates using a **trusted** Electron pointer move.
 *
 * A trusted move updates the real pointer state in the CSS engine, so `:hover` rules genuinely apply. This
 * is the low-level primitive: it performs a single move and does **not** wait for any state to settle
 * (callers poll their own readiness signal). Prefer {@link hoverElement} / {@link unhoverElement} for
 * element-relative moves.
 *
 * **Must be awaited** — see {@link clickElement}.
 *
 * @param params - The web-contents DIP coordinates to move to.
 * @returns A {@link Promise} that resolves once the move has been injected.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- The `async` is the cross-platform contract, not an implementation need: the mobile twin awaits a host round-trip, this one has nothing to await.
export async function moveMouse(params: MoveMouseParams): Promise<void> {
  getTargetWebContents(params.window).sendInputEvent({ type: 'mouseMove', x: Math.round(params.x), y: Math.round(params.y) });
}

/**
 * Presses a single key (optionally with modifiers) using **trusted** Electron keyboard input, firing the
 * full real key pipeline — `keydown` → `keypress` → `beforeinput` → `input` → `keyup`.
 *
 * It injects a trusted `keyDown` → `char` → `keyUp` sequence, delivered to the window's DOM-focused
 * element — unlike `dispatchEvent(new KeyboardEvent(...))`, which is untrusted and ignored by CodeMirror.
 * Use it for special keys (`'Enter'`, `'Escape'`, `'Tab'`, arrow keys) and modifier combinations. It does
 * **not** poll for any effect; the caller focuses the target first, then awaits the expected effect.
 *
 * A key held with Ctrl, Cmd or Alt makes no text, so no `char` is sent and `keypress` and the text events
 * do not fire. Ctrl and Alt together are AltGr, which makes text. Enter keeps its `char` under every modifier.
 *
 * **Must be awaited** — see {@link clickElement}.
 *
 * @param params - The key to press and any modifiers to hold.
 * @returns A {@link Promise} that resolves once the key press has been injected.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- The `async` is the cross-platform contract, not an implementation need: the mobile twin awaits a host round-trip, this one has nothing to await.
export async function pressKey(params: PressKeyParams): Promise<void> {
  const { key, modifiers = [] } = params;

  const electronModifiers = toElectronModifiers(modifiers);
  const webContents = getTargetWebContents(params.window);

  // A trusted key press is keyDown -> char -> keyUp: the full real key pipeline. A press that makes no
  // text has no char, as on a real keyboard.
  webContents.sendInputEvent({ keyCode: key, modifiers: electronModifiers, type: 'keyDown' });
  if (checkHasCharEvent(key, electronModifiers)) {
    webContents.sendInputEvent({ keyCode: key, modifiers: electronModifiers, type: 'char' });
  }
  webContents.sendInputEvent({ keyCode: key, modifiers: electronModifiers, type: 'keyUp' });
}

/**
 * Types text into a CodeMirror {@link Editor} using **trusted** Electron keyboard input.
 *
 * This focuses the editor (caret to end) and presses every code point of `text` via {@link pressKey} — the
 * same trusted sequence a real user produces — so the text reaches the document **only if the editor
 * genuinely holds focus**. After injecting the keystrokes it polls until the document reflects the input,
 * or a bounded timeout elapses (the expected outcome when the editor is read-only or focus was stolen).
 *
 * @param params - The editor to type into and the text to type.
 * @returns A {@link Promise} that resolves once the keystrokes have settled.
 */
export async function typeIntoEditor(params: TypeIntoEditorParams): Promise<void> {
  const FOCUS_SETTLE_DELAY_IN_MILLISECONDS = 300;

  const { editor, text } = params;
  const valueBeforeTyping = editor.getValue();
  const targetWindow = getEditorWindow(editor);

  // Focus the editor and place the caret at the end of the document.
  editor.focus();
  const lastLine = editor.lastLine();
  editor.setCursor(lastLine, editor.getLine(lastLine).length);

  // Let any focus trap (a `setTimeout(0)` re-focus) fire before typing, so stolen focus is detected.
  await sleep(FOCUS_SETTLE_DELAY_IN_MILLISECONDS);

  // Typing is pressing each character key in turn.
  for (const char of text) {
    await pressKey({ key: char, window: targetWindow });
  }

  // Poll until the document reflects the input or the timeout elapses, instead of a fixed settle.
  const startTime = Date.now();
  while (editor.getValue() === valueBeforeTyping && Date.now() - startTime < INPUT_TIMEOUT_IN_MILLISECONDS) {
    await sleep(INPUT_POLL_INTERVAL_IN_MILLISECONDS);
  }
}

/**
 * Moves the mouse pointer to a point just outside an element's bounding box using a **trusted** Electron
 * pointer move, then polls until the element no longer matches `:hover`.
 *
 * The inverse of {@link hoverElement}. When an element spans the full viewport (no point outside its box is
 * reachable), use {@link moveMouse} directly to move the pointer to a known empty coordinate instead.
 *
 * @param params - The element to move the pointer away from.
 * @returns A {@link Promise} that resolves once the element no longer matches `:hover`.
 * @throws When the element keeps matching `:hover`, which is what a full-viewport element does.
 */
export async function unhoverElement(params: UnhoverElementParams): Promise<void> {
  const OUTSIDE_OFFSET_IN_PIXELS = 1;

  const { element } = params;

  /*
   * Move to a point just outside the element's box. When flush against the viewport's left edge, use just
   * past the right edge. A full-viewport-width element should use `moveMouse` directly instead.
   *
   * The edge is SNAPPED away from the box before the offset is applied, and that is the whole correctness
   * of this function. A layout box rarely lands on a whole pixel, and `moveMouse` rounds — so subtracting
   * one from a fractional left edge rounds straight back onto the element's own pixel column and the
   * pointer never leaves. Measured on a bar whose `left` was 859.796875: the plain `left - 1` becomes 859
   * and `:hover` never clears, while `Math.floor(left) - 1` becomes 858 and it clears in 26 ms. Snapping
   * first means the offset is a whole pixel of real clearance instead of whatever the fraction leaves.
   */
  const rect = element.getBoundingClientRect();
  const x = rect.left >= OUTSIDE_OFFSET_IN_PIXELS
    ? Math.floor(rect.left) - OUTSIDE_OFFSET_IN_PIXELS
    : Math.ceil(rect.right) + OUTSIDE_OFFSET_IN_PIXELS;
  const y = rect.top + rect.height / CENTER_DIVISOR;
  await moveMouse({ window: getElementWindow(element), x, y });

  // Poll until the real `:hover` state has actually cleared, instead of a fixed settle.
  const startTime = Date.now();
  while (element.matches(':hover') && Date.now() - startTime < INPUT_TIMEOUT_IN_MILLISECONDS) {
    await sleep(INPUT_POLL_INTERVAL_IN_MILLISECONDS);
  }

  if (element.matches(':hover')) {
    throw new Error(
      `The pointer was moved outside the element's box, but it still matched \`:hover\` after ${String(INPUT_TIMEOUT_IN_MILLISECONDS)}ms. `
        + 'An element that spans the full viewport has no point outside its box to move to — use `moveMouse` to a known empty coordinate instead.'
    );
  }
}

/**
 * Checks whether a key press carries a `char` event.
 *
 * Chromium inserts the text of a `char` whatever modifiers it carries, so a `char` sent with Ctrl+A types an
 * `a` whenever nothing handles the `keydown`. Ctrl, Cmd and Alt each turn a key into a shortcut; Ctrl and Alt
 * together are AltGr, which does make text. Enter keeps its `char` under every modifier: it is what fires
 * `keypress` and activates a focused button.
 *
 * @param key - The Electron key name.
 * @param electronModifiers - The modifiers, already resolved.
 * @returns Whether to send the `char` event.
 */
function checkHasCharEvent(key: string, electronModifiers: readonly ElectronModifier[]): boolean {
  const isEnter = key === 'Enter' || key === 'Return';
  const isAltGrOrPlain = !electronModifiers.includes('meta') && electronModifiers.includes('control') === electronModifiers.includes('alt');
  return isEnter || isAltGrOrPlain;
}

function describeCenterCover(element: HTMLElement, cover: CenterCover): string {
  return `\`clickElement\` did not click ${describeElement(element)}: the point at its center (${String(Math.round(cover.x))}, ${String(Math.round(cover.y))}) belongs to `
    + `${describeElement(cover.hitElement)}, so the click would land there instead. `
    + 'Wait until the element is on top, or use `clickMouse` to click that point deliberately.';
}

// Describes an element for an error message: its tag and classes, which is what a reader greps for.
function describeElement(element: Element | null): string {
  if (!element) {
    return 'nothing';
  }

  const classNames = [...element.classList].map((className) => `.${className}`).join('');
  const suffix = classNames ? ` ${classNames}` : '';
  return `<${element.tagName.toLowerCase()}${suffix}>`;
}

/*
 * What a pointer event aimed at the element's center would reach instead of the element, or `null` when
 * that point belongs to the element (or something inside it).
 *
 * The hit test is asked of the element's OWN root. `Document.elementFromPoint` reports a hit inside a
 * shadow root as the shadow host, which the element does not contain, so every shadow-DOM target would be
 * refused however unobstructed it was. A `ShadowRoot` answers from its own tree. Outside a shadow
 * root the root is the element's own document, never the main window's, so a popout element is tested in
 * the popout. The caller has checked that the element is connected, so its root is always one of those two,
 * and both answer `elementFromPoint`.
 */
function findCenterCover(element: HTMLElement, rect: DOMRect): CenterCover | null {
  const x = rect.left + rect.width / CENTER_DIVISOR;
  const y = rect.top + rect.height / CENTER_DIVISOR;
  const hitElement = castTo<DocumentOrShadowRoot>(element.getRootNode()).elementFromPoint(x, y);
  return hitElement && element.contains(hitElement) ? null : { hitElement, x, y };
}

// The window that owns an editor's DOM, so typing into an editor in a popout goes to that popout.
function getEditorWindow(editor: Editor): Window {
  return editor.cm.dom.ownerDocument.defaultView ?? window;
}

// The window that owns an element, which is the window its viewport coordinates belong to.
function getElementWindow(element: Element): Window {
  return element.ownerDocument.defaultView ?? window;
}

/*
 * The Electron web contents trusted input is injected into. Every Obsidian window, the main one and each
 * popout, is its own web contents, and `remote.getCurrentWebContents()` answers for the window whose
 * `electron` bridge it is called through. So asking the TARGET window's own bridge is what aims the input
 * there; asking the main window's always delivered it to the main window, whatever the caller meant.
 * A window with no bridge (an iframe's) throws: falling back to the main window would be exactly that
 * misdirection.
 */
function getTargetWebContents(targetWindow: undefined | Window): CurrentWebContents {
  if (targetWindow === undefined || targetWindow === window) {
    // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- this branch is the main window: the target is undefined or the main window itself
    return window.electron.remote.getCurrentWebContents();
  }

  const { electron } = targetWindow as Partial<Pick<Window, 'electron'>>;
  if (!electron) {
    throw new Error(
      'Trusted input cannot reach this window: it has no Electron bridge (`window.electron`). '
        + 'Pass an Obsidian window, the main one or a popout (`leaf.view.containerEl.win`), not an iframe\'s.'
    );
  }

  return electron.remote.getCurrentWebContents();
}

// Maps Obsidian's `Modifier` names to Electron's lowercase `sendInputEvent` modifier names.
// Shared by every trusted-input helper, so a key press and a click cannot disagree on `'Mod'`.
function toElectronModifiers(modifiers: readonly Modifier[]): ElectronModifier[] {
  // 'Mod' is Obsidian's platform-agnostic modifier: Cmd (meta) on macOS, Ctrl elsewhere.
  const isMacOS = Platform.isMacOS;

  return modifiers.map((modifier): ElectronModifier => {
    switch (modifier) {
      case 'Alt': {
        return 'alt';
      }
      case 'Ctrl': {
        return 'control';
      }
      case 'Meta': {
        return 'meta';
      }
      case 'Mod': {
        return isMacOS ? 'meta' : 'control';
      }
      case 'Shift': {
        return 'shift';
      }
      default: {
        return assertNever(modifier);
      }
    }
  });
}

/*
 * Waits, for at most `INPUT_TIMEOUT_IN_MILLISECONDS`, until the element's center is inside its window's
 * viewport and belongs to the element, and its box has held still across two reads, then returns that box.
 * A center outside the viewport is scrolled into view first: a trusted click there reaches nothing of the
 * element at all. Past the bound it throws, naming what was wrong and, for a covered center, the cover.
 *
 * Clicking the center blindly let a settings row below the visible part of a dialog have its click land on
 * the `.modal-bg` backdrop, so the test failed seconds later, far from the cause.
 */
async function waitForCenterToBeOwn(element: HTMLElement, targetWindow: Window): Promise<DOMRect> {
  const startTime = Date.now();
  let previousRectKey = '';
  let hasScrolled = false;

  for (;;) {
    const rect = element.getBoundingClientRect();
    const rectKey = [rect.left, rect.top, rect.width, rect.height].join(',');
    const x = rect.left + rect.width / CENTER_DIVISOR;
    const y = rect.top + rect.height / CENTER_DIVISOR;
    let problem = '';
    let cover: CenterCover | null = null;

    if (!element.isConnected) {
      problem = 'it is not in the document';
    } else if (rect.width === 0 || rect.height === 0) {
      problem = 'it has no box (it is hidden, for example with `display: none`, or has no size)';
    } else if (x < 0 || y < 0 || x >= targetWindow.innerWidth || y >= targetWindow.innerHeight) {
      problem = `the point at its center (${String(Math.round(x))}, ${String(Math.round(y))}) is outside its window's `
        + `${String(targetWindow.innerWidth)}x${String(targetWindow.innerHeight)} viewport${hasScrolled ? ', even after scrolling it into view' : ''}`;
      element.scrollIntoView({ block: 'center', inline: 'center' });
      hasScrolled = true;
    } else {
      cover = findCenterCover(element, rect);
      if (!cover && rectKey !== previousRectKey) {
        problem = 'its box kept changing';
      }
    }

    if (!cover && !problem) {
      return rect;
    }

    if (Date.now() - startTime >= INPUT_TIMEOUT_IN_MILLISECONDS) {
      throw new Error(
        cover
          ? `${describeCenterCover(element, cover)} It was still covered after ${String(INPUT_TIMEOUT_IN_MILLISECONDS)}ms.`
          : `\`clickElement\` did not click ${describeElement(element)}: ${problem}, still after ${String(INPUT_TIMEOUT_IN_MILLISECONDS)}ms, `
            + 'so a click at its center would not reach it. Use `clickMouse` to click a point deliberately, whatever is there.'
      );
    }

    previousRectKey = rectKey;
    await sleep(INPUT_POLL_INTERVAL_IN_MILLISECONDS);
  }
}
