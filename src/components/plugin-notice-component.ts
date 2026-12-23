/**
 * @file
 *
 * Component that manages displaying notices to the user.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { ValueProvider } from '@mnaoumov/typescript-lib/value-provider';
import type { App } from 'obsidian';
import type { Promisable } from 'type-fest';

import { snapshot } from '@mnaoumov/typescript-lib/array';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { printError } from '@mnaoumov/typescript-lib/error';
import { noop } from '@mnaoumov/typescript-lib/function';
import {
  castTo,
  normalizeOptionalProperties
} from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { resolveValue } from '@mnaoumov/typescript-lib/value-provider';
import {
  ButtonComponent,
  Notice,
  setIcon
} from 'obsidian';

import type { NoticeButton } from '../notice-buttons.ts';

import { CssClass } from '../css-class.ts';
import { appendCodeBlock } from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import { createNoticeButtons } from '../notice-buttons.ts';
import { getObsidianLibState } from '../obsidian-lib-state.ts';
import { addPluginCssClasses } from '../plugin/plugin-context.ts';
import { ComponentEx } from './component-ex.ts';
import { MonkeyAroundComponent } from './monkey-around-component.ts';

const PERMANENT_NOTICES_STATE_KEY = 'plugin-notice-component:permanent-notices';
const PERMANENT_NOTICE_DURATION_IN_MILLISECONDS = 0;
const DEFAULT_DELAY_BEFORE_SHOW_IN_MILLISECONDS = 500;
// Obsidian's own default notice duration, applied by the `Notice` constructor when none is given. It is
// repeated here because restarting the countdown on an append goes through `setAutoHide`, which takes an
// explicit duration and so cannot fall back to that default itself.
const OBSIDIAN_DEFAULT_NOTICE_DURATION_IN_MILLISECONDS = 4000;

// Elements a user clicks to act on them rather than to dismiss the notice. A click landing on (or
// inside) one of these is kept from bubbling to the notice, so the notice stays open.
const INTERACTIVE_ELEMENT_SELECTOR = 'a, button, input, select, textarea, label, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="menuitem"]';

/**
 * How a new notice relates to the plugin's current notice — the one occupying the single per-plugin
 * slot this component keeps.
 *
 * Raw `new Notice(...)` calls always pile up, which is rarely what a plugin wants: usually only the
 * latest message matters. So the slot exists, and this chooses what a new message does with it.
 */
export enum PluginNoticeMode {
  /**
   * Adds the message to the current notice, so both messages stay visible in a single notice — for a
   * running account of an operation. The countdown restarts, so an appended message is readable for a
   * full duration rather than inheriting the remains of the current one.
   *
   * Falls back to {@link PluginNoticeMode.Replace} when there is no current notice on screen (it was
   * never shown, or it has since been dismissed).
   */
  Append = 'append',

  /**
   * Hides the current notice and shows this one in its place, so only the latest message is on screen.
   * This is the default, and the reason the slot exists.
   */
  Replace = 'replace',

  /**
   * Shows the message as its own notice, leaving the current one alone: both are on screen, piled up
   * like plain `new Notice(...)` calls. A separate notice never replaces, and is never replaced by, a
   * slot notice; any number of them coexist. They are still hidden together on unload.
   */
  Separate = 'separate'
}

/**
 * The event passed to {@link PluginNoticeComponentShowNoticeOptions.onCloseClick} when the notice's
 * close (X) button is clicked.
 */
export interface PluginNoticeCloseClickEvent {
  /**
   * Cancels the close, leaving the notice open.
   */
  readonly cancel: () => void;
}

/**
 * A handle to a delayed notice created by {@link PluginNoticeComponent.showNoticeAfterDelay}. It is a
 * {@link DisposableEx} (so it can be used with `using`) that also lets the content be updated while the
 * notice is shown.
 */
export interface PluginNoticeComponentDelayedNotice extends DisposableEx {
  /**
   * Replaces this handle's message, re-applying the plugin-name prefix, the interactive-click guard, and
   * the Cancel button. Useful for reporting progress. If the delay has not elapsed yet, the new content
   * becomes what is shown once it does.
   *
   * Only this handle's own message is rewritten: when the notice was joined rather than opened (see
   * {@link PluginNoticeComponentShowNoticeAfterDelayParams.mode}), the messages already in it are left
   * alone.
   *
   * @param content - The new notice content.
   */
  readonly setContent: (content: DocumentFragment | string) => void;
}

/**
 * Parameters for {@link PluginNoticeComponent.showNoticeAfterDelay}.
 */
export interface PluginNoticeComponentShowNoticeAfterDelayParams {
  /**
   * When provided, a Cancel button is appended to the notice; clicking it aborts this controller. When
   * omitted, no Cancel button is shown.
   */
  readonly abortController?: AbortController;

  /**
   * The text of the Cancel button shown when {@link PluginNoticeComponentShowNoticeAfterDelayParams.abortController}
   * is provided. When omitted, the localized `Cancel` label is used.
   */
  readonly cancelButtonText?: string;

  /**
   * The notice content, resolved lazily only if the delay elapses — so an operation that finishes
   * sooner never builds it.
   */
  readonly content: ValueProvider<DocumentFragment | string>;

  /**
   * How long the operation must run before the notice is shown. Operations that finish sooner never
   * show a notice, avoiding a distracting flash.
   *
   * @default `500`
   */
  readonly delayInMilliseconds?: number;

  /**
   * How this notice relates to the plugin's current notice — see {@link PluginNoticeMode}.
   *
   * {@link PluginNoticeMode.Separate} is worth considering for a long operation: on the default
   * {@link PluginNoticeMode.Replace} the progress notice takes the shared slot, so any ordinary notice
   * raised while the operation runs hides it, and the progress the user was watching does not come back.
   *
   * Whichever mode is used, the returned handle owns only ITS message: updating the content rewrites
   * that message alone, and disposing takes away only that message when the notice was already on
   * screen (a notice this handle opened is hidden as a whole).
   *
   * @default {@link PluginNoticeMode.Replace}
   */
  readonly mode?: PluginNoticeMode;
}

/**
 * Options for {@link PluginNoticeComponent.showNotice}.
 */
export interface PluginNoticeComponentShowNoticeOptions {
  /**
   * The buttons shown in one row under the message, spaced apart and wrapping when the notice is too narrow. Never
   * append bare `<button>` elements to the message instead: they touch each other, and a long label is cut off.
   *
   * A click on a button hides the notice before the button's action runs, unless {@link NoticeButton.shouldHideNotice}
   * is `false`. In a message joined to a notice that was already on screen ({@link PluginNoticeMode.Append}), it
   * removes that message alone.
   */
  readonly buttons?: readonly NoticeButton[];

  /**
   * Whether the notice should stay until it is replaced, the plugin is reloaded, or the user dismisses it.
   *
   * A permanent notice is shown with an infinite duration and is not hidden when the component unloads, so it can
   * communicate state that outlives the plugin (e.g. a cleanup that requires a reload). There is at most one permanent
   * notice per plugin: it is hidden by the next {@link PluginNoticeComponent.showNotice} call and dismissed
   * automatically the next time the component loads (i.e. when the plugin is re-enabled).
   *
   * @default `false`
   */
  readonly isPermanent?: boolean;

  /**
   * How this notice relates to the plugin's current notice — see {@link PluginNoticeMode}.
   *
   * A permanent notice cannot be {@link PluginNoticeMode.Separate} (it needs the shared slot it is
   * tracked in), and a notice that does not hide on click must be
   * {@link PluginNoticeMode.Separate} (so a later notice never silently replaces it); either
   * contradiction throws.
   *
   * @default {@link PluginNoticeMode.Replace}, or {@link PluginNoticeMode.Separate} when
   * {@link PluginNoticeComponentShowNoticeOptions.shouldHideOnClick} is `false`
   */
  readonly mode?: PluginNoticeMode;

  /**
   * A callback invoked when the user clicks the close (X) button, before the notice is hidden. Call
   * {@link PluginNoticeCloseClickEvent.cancel} on the event to cancel the close and keep the notice
   * open — for example after your own confirmation declines. An async callback is awaited before the
   * notice is hidden. Runs only when a close button is shown (both
   * {@link PluginNoticeComponentShowNoticeOptions.shouldHideOnClick} `= false` and
   * {@link PluginNoticeComponentShowNoticeOptions.shouldShowCloseButton} are set).
   */
  readonly onCloseClick?: ($event: PluginNoticeCloseClickEvent) => Promisable<void>;

  /**
   * A callback invoked when the notice is hidden — whether by the user closing it, by a later reusable
   * notice replacing it, by its duration elapsing, or on component unload. It runs at most once per
   * notice. The {@link PluginNoticeHideInfo} argument distinguishes a user close (the close button) from
   * a programmatic hide. An async callback is run fire-and-forget (its rejection surfaces through the
   * async-error pipeline).
   */
  readonly onHide?: (info: PluginNoticeHideInfo) => Promisable<void>;

  /**
   * Whether the notice hides itself after Obsidian's default duration. Pass `false` for a notice the user must read,
   * such as one about another plugin: it then stays until the user clicks it, a later notice replaces it, or the
   * component unloads. Combine it with {@link PluginNoticeMode.Separate} when several such notices may arrive at
   * once, so none replaces another unread.
   *
   * Unlike {@link PluginNoticeComponentShowNoticeOptions.shouldHideOnClick} `= false`, the notice still hides on a
   * click, like an ordinary Obsidian notice.
   *
   * @default `true`
   */
  readonly shouldAutoHide?: boolean;

  /**
   * Whether clicking the notice hides it. When `true` (the default), the notice dismisses on click like
   * a normal Obsidian notice. When `false`, the notice is hard to close: it does not dismiss on any stray
   * click, and instead shows a close (X) button that hides it directly (see
   * {@link PluginNoticeComponentShowNoticeOptions.shouldShowCloseButton} and
   * {@link PluginNoticeComponentShowNoticeOptions.onCloseClick}).
   *
   * A `shouldHideOnClick: false` notice is shown with an infinite duration and stands on its own
   * (implies {@link PluginNoticeMode.Separate}), so a later notice never silently replaces it; passing
   * any other {@link PluginNoticeComponentShowNoticeOptions.mode} together with `shouldHideOnClick: false`
   * throws.
   *
   * @default `true`
   */
  readonly shouldHideOnClick?: boolean;

  /**
   * Whether the close (X) button is shown on a hard-to-close notice
   * ({@link PluginNoticeComponentShowNoticeOptions.shouldHideOnClick} `= false`). When `false`, no close
   * button is rendered and the notice can only be hidden programmatically. Ignored unless
   * `shouldHideOnClick` is `false`.
   *
   * @default `true`
   */
  readonly shouldShowCloseButton?: boolean;

  /**
   * When provided, an Undo button is appended to the notice — for a "Done. Undo" notice after a rename or
   * a bulk edit. See {@link PluginNoticeUndoAction}.
   */
  readonly undo?: PluginNoticeUndoAction;
}

/**
 * Describes why a notice was hidden, passed to {@link PluginNoticeComponentShowNoticeOptions.onHide}.
 */
export interface PluginNoticeHideInfo {
  /**
   * Whether the notice was hidden by the user clicking its close (X) button specifically. Always implies
   * {@link PluginNoticeHideInfo.isUserAction}.
   */
  readonly isCloseButtonClicked: boolean;

  /**
   * Whether the notice was hidden by a user action — clicking the close (X) button, or clicking a
   * dismissible notice to dismiss it — as opposed to programmatically (a later reusable notice replacing
   * it, an explicit `hide()`, the duration elapsing, or component unload).
   */
  readonly isUserAction: boolean;
}

/**
 * An Undo action offered on a notice through {@link PluginNoticeComponentShowNoticeOptions.undo}.
 *
 * The button works once: the first press disables it and runs {@link PluginNoticeUndoAction.onUndo}, and
 * later presses do nothing, so an undo can never be run twice. When it settles, the notice holding the
 * button is replaced by a notice reporting the outcome. A failure is reported there once, as
 * `Undo failed: <message>`, and logged to the console; it is not rethrown, so the unhandled-error notice
 * does not report the same failure a second time.
 */
export interface PluginNoticeUndoAction {
  /**
   * The text of the Undo button. When omitted, the localized `Undo` label is used.
   */
  readonly buttonText?: string;

  /**
   * Performs the undo.
   *
   * @returns The message reporting the result, or `null` for the localized `Undone.`.
   */
  readonly onUndo: () => Promisable<DocumentFragment | null | string>;
}

interface PluginNoticeComponentAppendCloseButtonParams {
  readonly contentEl: HTMLElement;
  readonly getNotice: () => Notice | null;
  readonly onCloseClick?: ($event: PluginNoticeCloseClickEvent) => Promisable<void>;
}

interface PluginNoticeComponentAppendToCurrentNoticeParams {
  readonly durationInMilliseconds: null | number;
  readonly message: DocumentFragment | string;
  readonly onHide?: (info: PluginNoticeHideInfo) => Promisable<void>;
  readonly shouldRegisterAsPermanent: boolean;
}

interface PluginNoticeComponentBuildDelayedNoticeMessageParams {
  readonly abortController?: AbortController;
  readonly cancelButtonText?: string;
  readonly content: DocumentFragment | string;
}

interface PluginNoticeComponentBuildMessageWithButtonsParams {
  readonly buttons: readonly NoticeButton[];
  readonly getShownNotice: () => null | PluginNoticeComponentShownNotice;
  readonly message: DocumentFragment | string;
  readonly undo: PluginNoticeUndoAction | undefined;
}

interface PluginNoticeComponentBuildNoticeContentParams {
  /**
   * Resolves the notice this content belongs to, used by the close button's handler. The notice does
   * not exist yet when the content is built, so it is resolved lazily at click time. Required when a
   * close button is shown.
   */
  readonly getNotice?: () => Notice | null;

  /**
   * The message to display after the plugin name prefix.
   */
  readonly message: DocumentFragment | string;

  /**
   * Invoked when the close button is clicked; may cancel the close. See
   * {@link PluginNoticeComponentShowNoticeOptions.onCloseClick}.
   */
  readonly onCloseClick?: ($event: PluginNoticeCloseClickEvent) => Promisable<void>;

  /**
   * Whether the notice is hard to close: stops every click from dismissing it and, unless suppressed by
   * {@link PluginNoticeComponentBuildNoticeContentParams.shouldShowCloseButton}, adds a close button.
   *
   * @default `false`
   */
  readonly requiresExplicitClose?: boolean;

  /**
   * Whether the message is prefixed with the plugin name. Only a message that opens a notice is
   * prefixed; a message appended to one already showing it is not, so the name is not repeated on every
   * line.
   *
   * @default `true`
   */
  readonly shouldPrefixWithPluginName?: boolean;

  /**
   * Whether to render the close button when {@link PluginNoticeComponentBuildNoticeContentParams.requiresExplicitClose}.
   *
   * @default `true`
   */
  readonly shouldShowCloseButton?: boolean;
}

interface PluginNoticeComponentConstructorParams {
  readonly app: App;
  readonly pluginName: string;
}

/**
 * A built message: the wrapper element holding it, and the fragment that element sits in.
 *
 * The element is handed back because a notice can hold several of them (see {@link PluginNoticeMode.Append}),
 * so whoever owns one message has to be able to update or remove exactly that message. The reference
 * stays valid once the fragment is handed to `Notice`: appending a fragment moves its children rather
 * than copying them.
 */
interface PluginNoticeComponentNoticeContent {
  /**
   * The element wrapping this message alone.
   */
  readonly contentEl: HTMLElement;

  /**
   * The fragment holding {@link PluginNoticeComponentNoticeContent.contentEl}, ready to hand to `Notice`
   * or to append into one.
   */
  readonly fragment: DocumentFragment;
}

/**
 * A message that has been put on screen, and where it ended up.
 */
interface PluginNoticeComponentShownNotice {
  /**
   * The element holding this message alone, inside {@link PluginNoticeComponentShownNotice.notice}.
   */
  readonly contentEl: HTMLElement;

  /**
   * Whether this message created the notice, as opposed to joining one that was already on screen.
   * Only the creator may hide it; a joined message can merely remove itself.
   */
  readonly isNoticeOwned: boolean;

  /**
   * The notice the message is in.
   */
  readonly notice: Notice;
}

interface PluginNoticeComponentShowNoticeWithDurationParams {
  readonly durationInMilliseconds: null | number;
  readonly message: DocumentFragment | string;
  readonly mode: PluginNoticeMode;
  readonly onCloseClick: (($event: PluginNoticeCloseClickEvent) => Promisable<void>) | undefined;
  readonly onHide: ((info: PluginNoticeHideInfo) => Promisable<void>) | undefined;
  readonly requiresExplicitClose: boolean;
  readonly shouldRegisterAsPermanent: boolean;
  readonly shouldShowCloseButton: boolean;
}

/**
 * Manages showing plugin notices. By default a new notice hides the previous one, so only the latest
 * message is on screen; {@link PluginNoticeComponentShowNoticeOptions.mode} chooses otherwise — see
 * {@link PluginNoticeMode}.
 */
export class PluginNoticeComponent extends ComponentEx {
  /**
   * The Obsidian app instance.
   */
  protected readonly app: App;

  /**
   * The plugin name (shown as prefix in notices).
   */
  protected readonly pluginName: string;

  private readonly closeButtonClickedNotices = new WeakSet<Notice>();
  private notice: Notice | null = null;
  private readonly pendingTimerCancellations = new Set<() => void>();
  private readonly standaloneNotices = new Set<Notice>();
  private readonly userClickedNotices = new WeakSet<Notice>();

  /**
   * Creates a new plugin notice component.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: PluginNoticeComponentConstructorParams) {
    super();
    this.app = params.app;
    this.pluginName = params.pluginName;
  }

  /**
   * Dismisses the permanent notice left over from a previous load (e.g. a previous plugin session) on load.
   */
  public override onload(): void {
    super.onload();
    const permanentNotice = this.getPermanentNotice();
    permanentNotice?.hide();
    this.setPermanentNotice(null);
  }

  /**
   * Hides the current notice on unload, unless it is the permanent notice (which is meant to outlive the plugin).
   */
  public override onunload(): void {
    // Cancel any delayed notice whose timer has not fired yet, so it never appears after unload.
    for (const cancelPendingTimer of snapshot(this.pendingTimerCancellations)) {
      cancelPendingTimer();
    }
    if (this.getPermanentNotice() !== this.notice) {
      this.notice?.hide();
    }
    for (const standaloneNotice of this.standaloneNotices) {
      standaloneNotice.hide();
    }
    this.standaloneNotices.clear();
  }

  /**
   * Displays a notice message to the user.
   *
   * @param message - The message to display. The notice shows the plugin name above it, so a leading
   * `<plugin name>:` in the message is dropped rather than shown twice.
   * @param options - The options for displaying the notice.
   * @returns The notice object.
   */
  public showNotice(message: DocumentFragment | string, options: PluginNoticeComponentShowNoticeOptions = {}): Notice {
    const isPermanent = options.isPermanent ?? false;
    const shouldHideOnClick = options.shouldHideOnClick ?? true;
    const requiresExplicitClose = !shouldHideOnClick;
    const mode = options.mode ?? (requiresExplicitClose ? PluginNoticeMode.Separate : PluginNoticeMode.Replace);

    if (options.mode !== undefined && options.mode !== PluginNoticeMode.Separate && requiresExplicitClose) {
      throw new Error('A notice that does not hide on click must be shown in the separate mode.');
    }
    if (mode === PluginNoticeMode.Separate && isPermanent) {
      throw new Error('A permanent notice cannot be shown in the separate mode.');
    }

    const shouldAutoHide = options.shouldAutoHide ?? true;
    const durationInMilliseconds = isPermanent || requiresExplicitClose || !shouldAutoHide ? PERMANENT_NOTICE_DURATION_IN_MILLISECONDS : null;
    // The buttons have to know where their message ended up, which is known only once it is shown, so
    // they read this holder at click time.
    let shown: null | PluginNoticeComponentShownNotice = null;
    shown = this.showNoticeWithDuration({
      durationInMilliseconds,
      message: this.buildMessageWithButtons({ buttons: options.buttons ?? [], getShownNotice: () => shown, message, undo: options.undo }),
      mode,
      onCloseClick: options.onCloseClick,
      onHide: options.onHide,
      requiresExplicitClose,
      shouldRegisterAsPermanent: isPermanent,
      shouldShowCloseButton: options.shouldShowCloseButton ?? true
    });
    return shown.notice;
  }

  /**
   * Shows a notice describing a long-running operation, but only once the operation has run for longer
   * than {@link PluginNoticeComponentShowNoticeAfterDelayParams.delayInMilliseconds} — so operations
   * that finish sooner never flash a notice. The notice stays until the returned {@link DisposableEx} is
   * disposed (which also cancels the pending timer if it has not fired yet), so it can be used with
   * `using`. When an {@link PluginNoticeComponentShowNoticeAfterDelayParams.abortController} is given, a
   * Cancel button that aborts it is appended (and, being interactive, does not dismiss the notice).
   *
   * @example
   * ```ts
   * using _notice = pluginNoticeComponent.showNoticeAfterDelay({
   *   abortController,
   *   content: () => buildProgressFragment()
   * });
   * await runOperation(abortController.signal);
   * ```
   *
   * @param params - The parameters.
   * @returns A {@link PluginNoticeComponentDelayedNotice} that hides the notice (or cancels the pending
   * timer) when disposed and lets the content be updated while it is shown.
   */
  public showNoticeAfterDelay(params: PluginNoticeComponentShowNoticeAfterDelayParams): PluginNoticeComponentDelayedNotice {
    const mode = params.mode ?? PluginNoticeMode.Replace;
    // Where this message ended up: a notice of its own, or a chunk inside one that was already up. It
    // decides what `setContent` rewrites and what disposing takes away.
    let shown: null | PluginNoticeComponentShownNotice = null;
    let isDisposed = false;
    let timerId = 0;
    let currentContent: ValueProvider<DocumentFragment | string> = params.content;

    const cancelPendingTimer = (): void => {
      window.clearTimeout(timerId);
      this.pendingTimerCancellations.delete(cancelPendingTimer);
    };

    const buildDelayedMessage = (content: DocumentFragment | string): DocumentFragment =>
      this.buildDelayedNoticeMessage(normalizeOptionalProperties<PluginNoticeComponentBuildDelayedNoticeMessageParams>({
        abortController: params.abortController,
        cancelButtonText: params.cancelButtonText,
        content
      }));

    timerId = window.setTimeout(() => {
      cancelPendingTimer();
      invokeAsyncSafely(async () => {
        // Resolving the content is asynchronous, and the operation the notice describes keeps running
        // while it happens — so `setContent` can land in between. It cannot rewrite a notice that does
        // not exist yet, so resolve again whenever that happens: the notice must open with the message
        // the caller last asked for, not the one that was current when resolution started.
        let requestedContent: ValueProvider<DocumentFragment | string>;
        let resolvedContent: DocumentFragment | string;
        do {
          requestedContent = currentContent;
          resolvedContent = await resolveValue(requestedContent, {});
          // The handle may have been disposed while the content was being resolved; don't show a stale notice.
          if (isDisposed) {
            return;
          }
        } while (requestedContent !== currentContent);

        shown = this.showNoticeWithDuration({
          durationInMilliseconds: PERMANENT_NOTICE_DURATION_IN_MILLISECONDS,
          message: buildDelayedMessage(resolvedContent),
          mode,
          onCloseClick: undefined,
          onHide: undefined,
          requiresExplicitClose: false,
          shouldRegisterAsPermanent: false,
          shouldShowCloseButton: true
        });
      });
    }, params.delayInMilliseconds ?? DEFAULT_DELAY_BEFORE_SHOW_IN_MILLISECONDS);

    this.pendingTimerCancellations.add(cancelPendingTimer);

    const disposeNotice = (): void => {
      isDisposed = true;
      cancelPendingTimer();
      if (!shown) {
        return;
      }
      // A notice this handle opened goes away with it; a notice it merely joined belongs to whoever
      // opened it, so only this message is taken out of it.
      if (shown.isNoticeOwned) {
        shown.notice.hide();
        this.standaloneNotices.delete(shown.notice);
        if (this.notice === shown.notice) {
          this.notice = null;
        }
      } else {
        shown.contentEl.remove();
      }
    };

    return {
      dispose: disposeNotice,
      setContent: (content: DocumentFragment | string): void => {
        currentContent = content;
        if (!shown) {
          return;
        }
        // Swaps THIS message's element for a freshly built one, rather than rewriting the whole notice:
        // When the handle joined a notice that was already up, the other messages in it are not its to
        // overwrite. Rebuilding also re-applies the prefix, the interactive guard, and the Cancel button.
        const rebuilt = this.buildNoticeContent({
          message: buildDelayedMessage(content),
          shouldPrefixWithPluginName: shown.isNoticeOwned
        });
        shown.contentEl.replaceWith(rebuilt.fragment);
        shown = { ...shown, contentEl: rebuilt.contentEl };
      },
      [Symbol.dispose]: disposeNotice
    };
  }

  /**
   * Appends a close (X) button to the notice content. Clicking it fires
   * {@link PluginNoticeComponentAppendCloseButtonParams.onCloseClick} (which may cancel the close); if
   * not cancelled, it hides the notice and drops it from the standalone-notice tracking set. The hide is
   * marked as a close-button click so {@link PluginNoticeComponentShowNoticeOptions.onHide} can
   * distinguish it.
   *
   * @param params - The parameters.
   */
  private appendCloseButton(params: PluginNoticeComponentAppendCloseButtonParams): void {
    const { contentEl, getNotice, onCloseClick } = params;
    const closeButtonEl = contentEl.createEl('button', {
      attr: { 'aria-label': t(($) => $.obsidianLib.notices.closeAriaLabel) }
    });
    // Reuse Obsidian's modal close-button classes so this button matches the native modal close button
    // (look and hover); the stylesheet only positions it in the notice corner.
    addPluginCssClasses(closeButtonEl, CssClass.PluginNoticeCloseButton);
    closeButtonEl.addClasses([CssClass.ClickableIcon, CssClass.ModalHeaderButton]);
    setIcon(closeButtonEl, 'x');
    closeButtonEl.addEventListener('click', ($event) => {
      $event.stopPropagation();
      invokeAsyncSafely(async () => {
        let isCancelled = false;
        await onCloseClick?.({
          cancel: (): void => {
            isCancelled = true;
          }
        });
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Can be cancelled by the user.
        if (isCancelled) {
          return;
        }
        const notice = ensureNonNullable(getNotice());
        this.closeButtonClickedNotices.add(notice);
        notice.hide();
        this.standaloneNotices.delete(notice);
      });
    });
  }

  /**
   * Adds a message to the notice currently in the per-plugin slot, so both messages stay on screen in a
   * single notice.
   *
   * The appended message carries no plugin-name prefix — the notice already opens with one, and
   * repeating it on every line reads as noise. It is wrapped like any other notice content, so a link or
   * button inside it still keeps the notice open when clicked.
   *
   * Appending restarts the notice's countdown ({@link Notice.setAutoHide}), so the new message gets a
   * full duration instead of inheriting what was left of the current one — a line appended a moment
   * before the notice expires would otherwise flash and vanish.
   *
   * @param params - The parameters.
   * @returns The {@link PluginNoticeComponentShownNotice} describing the joined notice, or `null` when
   * there is nothing on screen to append to — the slot is empty, or its notice has since been dismissed
   * — and the caller should show a new notice instead.
   */
  private appendToCurrentNotice(params: PluginNoticeComponentAppendToCurrentNoticeParams): null | PluginNoticeComponentShownNotice {
    const { durationInMilliseconds, message, onHide, shouldRegisterAsPermanent } = params;
    const currentNotice = this.notice;
    // `isShown` is the same check Obsidian's own `Notice.hide` makes before animating a notice away, so
    // it is exactly "still on screen": a notice that expired or was dismissed has been detached.
    if (!currentNotice?.containerEl.isShown()) {
      return null;
    }

    const { contentEl, fragment } = this.buildNoticeContent({ message, shouldPrefixWithPluginName: false });
    currentNotice.messageEl.append(fragment);
    // A `null` duration means "Obsidian's own default", which only the constructor applies — so restart
    // the countdown with that same default rather than leaving the current one running.
    currentNotice.setAutoHide(durationInMilliseconds ?? OBSIDIAN_DEFAULT_NOTICE_DURATION_IN_MILLISECONDS);
    this.wireOnHide(currentNotice, onHide);
    // Only ever registers, never clears: the notice being appended to may already be this plugin's
    // permanent notice, and a later appended message is no reason to forget that.
    if (shouldRegisterAsPermanent) {
      this.setPermanentNotice(currentNotice);
    }
    return { contentEl, isNoticeOwned: false, notice: currentNotice };
  }

  /**
   * Builds the message for a delayed notice: the resolved content, optionally followed by a Cancel
   * button that aborts the provided controller when clicked.
   *
   * @param params - The parameters.
   * @returns A {@link DocumentFragment} holding the content and, if requested, a Cancel button.
   */
  private buildDelayedNoticeMessage(params: PluginNoticeComponentBuildDelayedNoticeMessageParams): DocumentFragment {
    const { abortController, cancelButtonText, content } = params;
    const fragment = createFragment();
    if (typeof content === 'string') {
      fragment.appendText(content);
    } else {
      fragment.append(content);
    }

    if (abortController) {
      // `ButtonComponent` requires an `HTMLElement` parent, so build it on a throwaway
      // detached element and move its `buttonEl` into the fragment.
      const cancelButton = new ButtonComponent(createDiv());
      cancelButton.setButtonText(cancelButtonText ?? t(($) => $.obsidianLib.buttons.cancel));
      addPluginCssClasses(cancelButton.buttonEl, CssClass.CancelButton);
      // The click is wired via `addEventListener` rather than `ButtonComponent.onClick` so it
      // bubbles through the interactive-element guard (keeping the notice open) and stays
      // directly exercisable via a dispatched DOM event in unit tests.
      cancelButton.buttonEl.addEventListener('click', () => {
        abortController.abort();
      });
      const rowEl = createNoticeButtons({ buttons: [], hideNotice: noop });
      rowEl.append(cancelButton.buttonEl);
      fragment.append(rowEl);
    }
    return fragment;
  }

  /**
   * Builds a message followed by one row holding its buttons and its one-shot Undo button. See
   * {@link PluginNoticeUndoAction}.
   *
   * @param params - The parameters.
   * @returns A {@link DocumentFragment} holding the message and the row, or the message itself when it has no buttons.
   */
  private buildMessageWithButtons(params: PluginNoticeComponentBuildMessageWithButtonsParams): DocumentFragment | string {
    const { buttons, getShownNotice, message, undo } = params;
    if (buttons.length === 0 && !undo) {
      return message;
    }
    const fragment = createFragment();
    if (typeof message === 'string') {
      fragment.appendText(message);
    } else {
      fragment.append(message);
    }

    const rowEl = createNoticeButtons({
      buttons,
      hideNotice: () => {
        this.dismissShownNotice(ensureNonNullable(getShownNotice()));
      }
    });
    fragment.append(rowEl);

    if (undo) {
      const undoButton = new ButtonComponent(rowEl);
      undoButton.setButtonText(undo.buttonText ?? t(($) => $.obsidianLib.buttons.undo));
      addPluginCssClasses(undoButton.buttonEl, CssClass.UndoButton);
      // `once` makes the button one-shot by construction: the listener is gone after the first press, so
      // an undo cannot run twice even if something re-enables the button. Disabling it shows that state.
      // The listener is added directly, like the Cancel button's, so it bubbles through the interactive
      // guard that keeps the notice open.
      undoButton.buttonEl.addEventListener('click', () => {
        undoButton.setDisabled(true);
        invokeAsyncSafely(async () => {
          await this.runUndo(undo, ensureNonNullable(getShownNotice()));
        });
      }, { once: true });
    }
    return fragment;
  }

  /**
   * Builds the notice content wrapped in a container that keeps the notice open when an interactive
   * element inside it is clicked. Obsidian dismisses a notice on any click that bubbles up to its
   * element; the container intercepts clicks originating on an interactive element (a link, button,
   * input, etc.) and stops them there, so the element's own handler still runs but the notice stays.
   *
   * @param params - The parameters.
   * @returns The {@link PluginNoticeComponentNoticeContent} holding the wrapped notice content.
   */
  private buildNoticeContent(params: PluginNoticeComponentBuildNoticeContentParams): PluginNoticeComponentNoticeContent {
    const { getNotice, onCloseClick, requiresExplicitClose = false, shouldPrefixWithPluginName = true, shouldShowCloseButton = true } = params;
    const message = this.stripPluginNamePrefix(params.message);
    const fragment = createFragment();
    const contentEl = fragment.createDiv();
    addPluginCssClasses(contentEl, CssClass.PluginNoticeContent);
    if (shouldPrefixWithPluginName) {
      contentEl.append(this.buildPrefixedMessage(message));
    } else if (typeof message === 'string') {
      contentEl.appendText(message);
    } else {
      contentEl.append(message);
    }
    contentEl.addEventListener('click', ($event) => {
      // A hard-to-close notice must not dismiss on any stray click; only its close button may hide it.
      if (requiresExplicitClose) {
        $event.stopPropagation();
        return;
      }
      if (isInteractiveClickTarget($event.target)) {
        $event.stopPropagation();
      }
    });

    if (requiresExplicitClose && shouldShowCloseButton) {
      this.appendCloseButton(normalizeOptionalProperties<PluginNoticeComponentAppendCloseButtonParams>({
        contentEl,
        getNotice: ensureNonNullable(getNotice),
        onCloseClick
      }));
    }
    return { contentEl, fragment };
  }

  /**
   * Builds the notice content, prefixing the message with the plugin name in a styled element so it is
   * visually distinguished from the message body.
   *
   * The name is rendered as inline code, the way every plugin name in the UI is, inside a span that keeps
   * the prefix's own layout and accent color.
   *
   * @param message - The message to display after the plugin name prefix.
   * @returns A {@link DocumentFragment} with the styled plugin name prefix followed by the message.
   */
  private buildPrefixedMessage(message: DocumentFragment | string): DocumentFragment {
    const fragment = createFragment();
    const nameEl = createSpan();
    appendCodeBlock(nameEl, this.pluginName);
    addPluginCssClasses(nameEl, CssClass.PluginNoticeName);
    fragment.append(nameEl);
    if (!this._loaded) {
      fragment.appendText(' (unloaded)');
    }
    fragment.appendText('\n');
    if (typeof message === 'string') {
      fragment.appendText(message);
    } else {
      fragment.append(message);
    }
    return fragment;
  }

  /**
   * Takes a shown message off the screen: hides the notice it opened, or removes only the message when it joined a
   * notice that was already there.
   *
   * @param shown - Where the message ended up.
   */
  private dismissShownNotice(shown: PluginNoticeComponentShownNotice): void {
    if (!shown.isNoticeOwned) {
      shown.contentEl.remove();
      return;
    }
    shown.notice.hide();
    this.standaloneNotices.delete(shown.notice);
  }

  private getPermanentNotice(): Notice | null {
    return this.getPermanentNotices().get(this.pluginName) ?? null;
  }

  private getPermanentNotices(): Map<string, Notice> {
    return getObsidianLibState<Map<string, Notice>>(PERMANENT_NOTICES_STATE_KEY, new Map<string, Notice>()).value;
  }

  /**
   * Measures a leading `<plugin name>:` in a message, together with the whitespace around the colon and
   * after it.
   *
   * @param text - The message text.
   * @returns The length of the prefix, or `0` when the text does not open with this plugin's name and a
   * colon.
   */
  private getPluginNamePrefixLength(text: string): number {
    if (!this.pluginName || !text.startsWith(this.pluginName)) {
      return 0;
    }
    const separatorMatch = /^\s*:\s*/.exec(text.slice(this.pluginName.length));
    return separatorMatch ? this.pluginName.length + separatorMatch[0].length : 0;
  }

  /**
   * Makes a notice hard to close: marks its outer element (so the CSS neutralizes its padding) and
   * installs a capture-phase click guard that stops every click except on an interactive element (a
   * button, link, the close button, etc.) from reaching Obsidian's own dismiss handler — so an
   * interactive child's own handler still runs while a stray click cannot dismiss the notice.
   *
   * @param notice - The notice to guard.
   * @param requiresExplicitClose - Whether the notice requires explicit close; when `false`, nothing is
   * installed.
   */
  private installExplicitCloseGuards(notice: Notice, requiresExplicitClose: boolean): void {
    if (!requiresExplicitClose) {
      return;
    }
    // The outer `.notice` element (`containerEl`) carries Obsidian's dismiss-on-click handler and the
    // padding a stray click could land on; mark it so the stylesheet drops that padding.
    addPluginCssClasses(notice.containerEl, CssClass.PluginNoticeRequiresExplicitClose);
    // Stop every click on the notice — except on an interactive element — from reaching Obsidian's
    // dismiss handler. Registered in the capture phase on the outermost element so it always runs first.
    // Letting a click reach an interactive child (a button, link, the close button, etc.) is what keeps
    // its own handler working; the bubble-phase guard on the content wrapper then stops that click from
    // bubbling up to Obsidian's dismiss handler, so the notice still stays open.
    notice.containerEl.addEventListener('click', ($event) => {
      if (isInteractiveClickTarget($event.target)) {
        return;
      }
      $event.stopPropagation();
    }, { capture: true });
  }

  /**
   * Tracks a click on the notice so {@link PluginNoticeComponentShowNoticeOptions.onHide} can report a
   * user dismissal. Obsidian hides a dismissible notice synchronously during the click, so a
   * capture-phase listener marks the notice before that hide runs; the mark is cleared after the event
   * so a later programmatic hide is not misattributed. A close-button click is tracked separately (see
   * {@link PluginNoticeComponent.appendCloseButton}).
   *
   * @param notice - The notice to track.
   */
  private installUserClickTracking(notice: Notice): void {
    notice.containerEl.addEventListener('click', () => {
      // Obsidian dismisses a dismissible notice synchronously during this click, so mark it now (before
      // that hide runs) and clear it on the next microtask — after any synchronous dismiss, but before a
      // later programmatic hide, so that hide is not misattributed as a user action.
      this.userClickedNotices.add(notice);
      queueMicrotask(() => {
        this.userClickedNotices.delete(notice);
      });
    }, { capture: true });
  }

  /**
   * Runs an Undo action and replaces the notice that offered it with one reporting the outcome.
   *
   * @param undo - The Undo action.
   * @param shown - Where the message holding the Undo button ended up.
   */
  private async runUndo(undo: PluginNoticeUndoAction, shown: PluginNoticeComponentShownNotice): Promise<void> {
    let resultMessage: DocumentFragment | string;
    try {
      resultMessage = await undo.onUndo() ?? t(($) => $.obsidianLib.notices.undone);
    } catch (error) {
      // Reported once, in the result notice, with the details in the console. Rethrowing would make the
      // async-error pipeline show its own notice about the same failure.
      printError(error);
      resultMessage = t(($) => $.obsidianLib.notices.undoFailed, { message: getErrorMessage(error) });
    }

    // The result notice takes the slot, which hides the offering notice when it is there. A notice of its
    // own (the separate mode) is not in the slot, so it is hidden here.
    if (shown.isNoticeOwned && shown.notice !== this.notice) {
      this.dismissShownNotice(shown);
    }
    this.showNotice(resultMessage);
  }

  private setPermanentNotice(notice: Notice | null): void {
    const map = this.getPermanentNotices();
    if (notice) {
      map.set(this.pluginName, notice);
    } else {
      map.delete(this.pluginName);
    }
  }

  /**
   * Shows a notice with the given duration, placing it according to its {@link PluginNoticeMode}: a
   * {@link PluginNoticeMode.Replace} notice takes the per-plugin slot (hiding whatever was in it, and
   * optionally registering as this plugin's permanent notice), an {@link PluginNoticeMode.Append} one
   * joins the notice already in the slot, and a {@link PluginNoticeMode.Separate} one is tracked on its
   * own, leaving the slot untouched.
   *
   * @param params - The parameters.
   * @returns The {@link PluginNoticeComponentShownNotice} describing where the message ended up.
   */
  private showNoticeWithDuration(params: PluginNoticeComponentShowNoticeWithDurationParams): PluginNoticeComponentShownNotice {
    const { durationInMilliseconds, message, mode, onCloseClick, onHide, requiresExplicitClose, shouldRegisterAsPermanent, shouldShowCloseButton } = params;
    // Obsidian's `Notice` treats an omitted duration as its default, so map the `null` "no explicit
    // duration" value to `undefined`.
    const noticeDurationInMilliseconds = durationInMilliseconds ?? undefined;

    if (mode === PluginNoticeMode.Append) {
      const appendedNotice = this.appendToCurrentNotice(normalizeOptionalProperties<PluginNoticeComponentAppendToCurrentNoticeParams>({
        durationInMilliseconds,
        message,
        onHide,
        shouldRegisterAsPermanent
      }));
      if (appendedNotice) {
        return appendedNotice;
      }
      // Nothing on screen to append to, so this message becomes the slot's notice instead.
    }

    const hasCloseButton = requiresExplicitClose && shouldShowCloseButton;
    // The close button's click handler needs the `Notice`, which does not exist until it is built from
    // this content; capture it lazily via a holder resolved at click time. The getter is created only
    // when a close button is shown.
    let builtNotice: Notice | null = null;
    const { contentEl, fragment } = this.buildNoticeContent(normalizeOptionalProperties<PluginNoticeComponentBuildNoticeContentParams>({
      getNotice: hasCloseButton ? (): Notice | null => builtNotice : undefined,
      message,
      onCloseClick,
      requiresExplicitClose,
      shouldShowCloseButton
    }));

    if (mode === PluginNoticeMode.Separate) {
      builtNotice = new Notice(fragment, noticeDurationInMilliseconds);
      this.installExplicitCloseGuards(builtNotice, requiresExplicitClose);
      this.installUserClickTracking(builtNotice);
      this.wireOnHide(builtNotice, onHide);
      this.standaloneNotices.add(builtNotice);
      return { contentEl, isNoticeOwned: true, notice: builtNotice };
    }

    this.notice?.hide();
    builtNotice = new Notice(fragment, noticeDurationInMilliseconds);
    this.notice = builtNotice;
    this.installExplicitCloseGuards(builtNotice, requiresExplicitClose);
    this.installUserClickTracking(builtNotice);
    this.wireOnHide(builtNotice, onHide);

    this.setPermanentNotice(shouldRegisterAsPermanent ? builtNotice : null);
    return { contentEl, isNoticeOwned: true, notice: builtNotice };
  }

  /**
   * Drops a leading `<plugin name>:` from a message. The notice already opens with the plugin name in its
   * own styled header, so a message that repeats it reads as the name twice.
   *
   * A fragment is matched on its text, so a name wrapped in an element (such as inline code) still
   * counts; the prefix is cut out of its text nodes, and an element it leaves empty is removed. The name
   * is matched exactly, and only at the start: a message that merely mentions the name later is left
   * alone.
   *
   * @param message - The message.
   * @returns The message without the prefix. A fragment is changed in place and returned.
   */
  private stripPluginNamePrefix(message: DocumentFragment | string): DocumentFragment | string {
    if (typeof message === 'string') {
      return message.slice(this.getPluginNamePrefixLength(message));
    }

    let remainingLength = this.getPluginNamePrefixLength(message.textContent);
    if (remainingLength === 0) {
      return message;
    }

    for (const textNode of getTextNodes(message)) {
      if (textNode.data.length > remainingLength) {
        textNode.data = textNode.data.slice(remainingLength);
        break;
      }
      remainingLength -= textNode.data.length;
      // Climb to the outermost element holding nothing but this text, so no empty wrapper is left behind.
      // A node directly in the fragment has no parent element, which is where the climb stops.
      let emptiedNode: ChildNode = textNode;
      while (emptiedNode.parentElement?.childNodes.length === 1) {
        emptiedNode = emptiedNode.parentElement;
      }
      emptiedNode.remove();
      if (remainingLength === 0) {
        break;
      }
    }
    return message;
  }

  /**
   * Wraps a notice's `hide` so the given callback runs the first time the notice is hidden — by the
   * user, by a replacing notice, by its duration elapsing, or on unload. Does nothing when no callback
   * is given.
   *
   * @param notice - The notice whose `hide` to wrap.
   * @param onHide - The callback to invoke on the first hide, or `undefined` to skip wrapping.
   */
  private wireOnHide(notice: Notice, onHide: ((info: PluginNoticeHideInfo) => Promisable<void>) | undefined): void {
    if (!onHide) {
      return;
    }
    // Run `onHide` the first time the notice is hidden. A `once` patch on `hide` intercepts exactly one
    // call then uninstalls itself (unloading this dedicated component), so there is no manual
    // single-fire bookkeeping and no lingering patch on the transient notice. The user-close flags were
    // set before `hide()` was invoked (see `appendCloseButton` / `installUserClickTracking`), so they
    // still hold when read here after `fallback()`.
    const patchComponent = new MonkeyAroundComponent();
    patchComponent.load();
    patchComponent.registerMethodPatch({
      $object: notice,
      methodName: 'hide',
      once: true,
      patchHandler: ({ fallback }) => {
        fallback();
        const isCloseButtonClicked = this.closeButtonClickedNotices.has(notice);
        const isUserAction = isCloseButtonClicked || this.userClickedNotices.has(notice);
        invokeAsyncSafely(async () => {
          await onHide({ isCloseButtonClicked, isUserAction });
        });
      }
    });
  }
}

/**
 * Reads the message of a thrown value for a notice.
 *
 * @param error - The thrown value.
 * @returns The error's message, or the value converted to a string when it is not an error.
 */
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Collects the text nodes under a node, in document order.
 *
 * @param node - The node to walk.
 * @returns The text nodes.
 */
function getTextNodes(node: Node): Text[] {
  const textNodes: Text[] = [];
  for (const childNode of node.childNodes) {
    if (isTextNode(childNode)) {
      textNodes.push(childNode);
    } else {
      textNodes.push(...getTextNodes(childNode));
    }
  }
  return textNodes;
}

/**
 * Checks whether a node is an element. It reads the node type rather than `instanceof Element`, which before Obsidian
 * `1.16.0` is false for a node from a popout window's realm.
 *
 * @param node - The node to check.
 * @returns Whether the node is an element.
 */
function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

/**
 * Checks whether a click landed on an interactive element of a notice, or inside one.
 *
 * @param target - The click target, which is always a node of the notice the listener sits on.
 * @returns Whether the target is an interactive element or inside one.
 */
function isInteractiveClickTarget(target: EventTarget | null): boolean {
  const node = castTo<Node | null>(target);
  return node !== null && isElement(node) && node.closest(INTERACTIVE_ELEMENT_SELECTOR) !== null;
}

/**
 * Checks whether a node is a text node. It reads the node type rather than `instanceof Text`, which is
 * false for a node from a popout window's realm.
 *
 * @param node - The node to check.
 * @returns Whether the node is a text node.
 */
function isTextNode(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}
