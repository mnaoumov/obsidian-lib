/**
 * @file
 *
 * Contains class {@link CoreCommandReplacementComponent} that lets a plugin's commands take over built-in Obsidian
 * commands: the user's hotkeys on a built-in command open the plugin's command, and the built-in duplicate leaves the
 * command palette.
 *
 * Read from Obsidian `1.16.0`: `HotkeyManager.onTrigger` resolves every hotkey with `app.commands.findCommand(id)` and
 * runs `executeCommand` on what it returns, and `executeCommandById` (the empty-state "Go to file" link, the mobile
 * toolbar, the CLI `command` handler) goes through `findCommand` too. The command palette lists `listCommands()`. The
 * Hotkeys settings tab reads `app.commands.commands` directly, so the built-in command and the user's hotkey on it
 * stay visible and editable there. Core menus and ribbon buttons call the core plugin instance directly, so they are
 * not covered: {@link CoreCommandReplacementComponentConstructorParams.onActivate} and
 * {@link CoreCommandReplacementComponentConstructorParams.onDeactivate} are where a plugin hides those itself.
 */

import type { InternalPluginNameType } from '@obsidian-typings/obsidian-public-latest';
import type {
  App,
  Command
} from 'obsidian';
import type { Promisable } from 'type-fest';

import {
  convertAsyncToSync,
  invokeAsyncSafely
} from '@mnaoumov/typescript-lib/async';
import { ButtonComponent } from 'obsidian';

import type { PluginNoticeComponent } from './plugin-notice-component.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { CssClass } from '../css-class.ts';
import {
  asCodeBlock,
  createFragmentWithCodeBlocks
} from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import { getObsidianLibState } from '../obsidian-lib-state.ts';
import { ComponentEx } from './component-ex.ts';
import { CorePluginToggleComponent } from './core-plugin-toggle-component.ts';
import { MonkeyAroundComponent } from './monkey-around-component.ts';

/**
 * One built-in command a plugin command takes over.
 */
export interface CoreCommandReplacement {
  /**
   * The id of the built-in command, as `app.commands.commands` keys it, e.g. `switcher:open` or `editor:attach-file`.
   */
  readonly coreCommandId: string;

  /**
   * The plugin's own command id, as the plugin passed it to `addCommand`, without the `<pluginId>:` prefix Obsidian
   * adds.
   */
  readonly pluginCommandId: string;
}

/**
 * Parameters for the {@link CoreCommandReplacementComponent} constructor.
 */
export interface CoreCommandReplacementComponentConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The id of the core plugin that owns the built-in commands, e.g. `InternalPluginName.NoteComposer`. Absent for app
   * commands such as `editor:attach-file`, which no core plugin owns; the notice then offers no Disable button.
   */
  readonly corePluginId?: InternalPluginNameType;

  /**
   * The name of the built-in feature, for display, e.g. `Note composer`.
   */
  readonly featureName: string;

  /**
   * Returns the plugin's `Replace the built-in <feature>` setting. Read on load and on every {@link CoreCommandReplacementComponent.refresh}.
   *
   * @returns Whether the replacement is on.
   */
  readonly isEnabledProvider: () => boolean;

  /**
   * Runs each time the replacement becomes active, for the parts of the built-in feature the command patches do not
   * reach, such as its menu items and ribbon button.
   *
   * @returns A {@link Promise} or `void`. A rejection is reported through the library's async error handling.
   */
  readonly onActivate?: () => Promisable<void>;

  /**
   * Runs each time the replacement stops being active, including when this component unloads while it is active.
   *
   * @returns A {@link Promise} or `void`. A rejection is reported through the library's async error handling.
   */
  readonly onDeactivate?: () => Promisable<void>;

  /**
   * The plugin's `manifest.id`, which prefixes its command ids.
   */
  readonly pluginId: string;

  /**
   * The plugin's `manifest.name`, for display.
   */
  readonly pluginName: string;

  /**
   * The plugin's notice component, which shows the offer and the conflict notice.
   */
  readonly pluginNoticeComponent: PluginNoticeComponent;

  /**
   * Provides the plugin's settings component, whose `data.json` remembers that the offer was answered.
   *
   * A provider rather than the component itself, because a plugin replaces its settings component while it loads.
   *
   * @returns The settings component.
   */
  readonly pluginSettingsComponentProvider: () => CoreCommandReplacementSettingsComponent;

  /**
   * A stable id of this replacement within the plugin, e.g. `note-composer`, which keys the stored answer to the offer.
   */
  readonly replacementId: string;

  /**
   * The built-in commands to take over, and the plugin commands that take them over.
   */
  readonly replacements: readonly CoreCommandReplacement[];

  /**
   * Turns the plugin's `Replace the built-in <feature>` setting on and saves it. The offer's Replace button calls it,
   * then {@link CoreCommandReplacementComponent.refresh}.
   *
   * @returns A {@link Promise} that resolves once the setting is saved.
   */
  readonly turnOn: () => Promise<void>;
}

/**
 * The stored answers to the replacement offers, kept under {@link CORE_COMMAND_REPLACEMENT_RECORD_KEY} of the
 * library's reserved `data.json` record, keyed by {@link CoreCommandReplacementComponentConstructorParams.replacementId}.
 *
 * A wire format between plugin versions and devices: fields are only ever added, and an absent field means the default.
 */
export type CoreCommandReplacementRecord = Readonly<Record<string, CoreCommandReplacementRecordEntry>>;

/**
 * The stored answer to one replacement offer.
 */
export interface CoreCommandReplacementRecordEntry {
  /**
   * Whether the user answered the offer. `true` stops it from showing by itself again.
   */
  readonly isAnswered?: boolean;
}

/**
 * The part of the settings component the replacement stores its record through.
 */
export type CoreCommandReplacementSettingsComponent = Pick<
  PluginSettingsComponentBase<object>,
  'getLibraryRecordValue' | 'setLibraryRecordValue' | 'whenLoadedFromFile'
>;

/**
 * The key of the replacement record in the library's reserved `data.json` record.
 */
export const CORE_COMMAND_REPLACEMENT_RECORD_KEY = 'coreCommandReplacement';

/**
 * The shared-state bag key of the replacement owners: a `Map` from a built-in command id to the plugin that replaces
 * it. A cross-copy wire format: plain data only, fields only ever added.
 */
export const CORE_COMMAND_REPLACEMENT_OWNERS_STATE_KEY = 'coreCommandReplacementOwnersV1';

/**
 * The plugin that replaces a built-in command, as recorded in the shared-state bag.
 */
export interface CoreCommandReplacementOwner {
  /**
   * The owning plugin's `manifest.id`.
   */
  readonly pluginId: string;

  /**
   * The owning plugin's `manifest.name`.
   */
  readonly pluginName: string;
}

/**
 * Lets a plugin's commands take over built-in Obsidian commands while the plugin's `Replace the built-in <feature>`
 * setting is on.
 *
 * While active, `app.commands.findCommand` answers a replaced built-in id with the plugin's command, so every hotkey on
 * the built-in command opens the plugin's; when the plugin command is not registered, the built-in one is answered as
 * before. `app.commands.listCommands` leaves the replaced built-in commands out, so the command palette lists no
 * duplicate. Only one plugin replaces a given built-in command: the first to activate owns it in the shared-state bag,
 * and a later one leaves that command alone and says so in a notice.
 *
 * While the built-in feature is on and the setting is off, the component offers the choice once: Replace the built-in
 * feature (recommended), Disable the built-in feature (only for a core plugin), or Keep both. A settings button can
 * show it again through {@link CoreCommandReplacementComponent.showOffer}.
 */
export class CoreCommandReplacementComponent extends ComponentEx {
  /**
   * Whether the replacement is active now.
   *
   * @returns `true` while the command patches are installed.
   */
  public get isActive(): boolean {
    return this.activeComponent !== null;
  }

  /**
   * The Obsidian app instance.
   */
  protected readonly app: App;

  /**
   * The id of the core plugin that owns the built-in commands, if any.
   */
  protected readonly corePluginId: InternalPluginNameType | undefined;

  /**
   * The name of the built-in feature, for display.
   */
  protected readonly featureName: string;

  /**
   * The plugin's `manifest.id`.
   */
  protected readonly pluginId: string;

  /**
   * The plugin's `manifest.name`.
   */
  protected readonly pluginName: string;

  /**
   * The plugin's notice component.
   */
  protected readonly pluginNoticeComponent: PluginNoticeComponent;

  /**
   * The built-in commands to take over.
   */
  protected readonly replacements: readonly CoreCommandReplacement[];
  private activeComponent: MonkeyAroundComponent | null = null;
  private readonly isEnabledProvider: () => boolean;
  private readonly onActivate: (() => Promisable<void>) | undefined;
  private readonly onDeactivate: (() => Promisable<void>) | undefined;
  private readonly pluginSettingsComponentProvider: () => CoreCommandReplacementSettingsComponent;
  private readonly replacementId: string;

  private readonly turnOn: () => Promise<void>;

  /**
   * Creates a new instance of the {@link CoreCommandReplacementComponent} class.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: CoreCommandReplacementComponentConstructorParams) {
    super();
    this.app = params.app;
    this.corePluginId = params.corePluginId;
    this.featureName = params.featureName;
    this.isEnabledProvider = params.isEnabledProvider;
    this.onActivate = params.onActivate;
    this.onDeactivate = params.onDeactivate;
    this.pluginId = params.pluginId;
    this.pluginName = params.pluginName;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.pluginSettingsComponentProvider = params.pluginSettingsComponentProvider;
    this.replacements = params.replacements;
    this.replacementId = params.replacementId;
    this.turnOn = params.turnOn;
  }

  /**
   * Returns the description of the plugin's `Replace the built-in <feature>` setting, naming the built-in commands it
   * takes over.
   *
   * @returns The description.
   */
  public getSettingDescription(): DocumentFragment {
    const commandNames = this.replacements.map(({ coreCommandId }) => asCodeBlock(this.getCoreCommandName(coreCommandId))).join(', ');
    return createFragmentWithCodeBlocks(t(($) => $.obsidianLib.coreCommandReplacement.settingDescription, { commandNames }));
  }

  /**
   * Returns the name of the plugin's setting: `Replace the built-in <feature>`, the one wording every plugin uses.
   *
   * @returns The name.
   */
  public getSettingName(): string {
    return t(($) => $.obsidianLib.coreCommandReplacement.settingName, { featureName: this.featureName });
  }

  /**
   * Re-reads the setting, then waits for the settings to load and offers the choice once when the built-in feature is
   * on and the setting is off.
   */
  public override onload(): void {
    this.refresh();
    this.register(() => {
      this.deactivate();
    });

    invokeAsyncSafely(async () => {
      await this.pluginSettingsComponentProvider().whenLoadedFromFile();
      this.refresh();
      if (this.corePluginId === undefined) {
        await this.offerIfNeeded();
      }
    });

    if (this.corePluginId !== undefined) {
      this.addChild(
        new CorePluginToggleComponent({
          app: this.app,
          corePluginId: this.corePluginId,
          onEnable: (): Promise<void> => this.offerIfNeeded()
        })
      );
    }
  }

  /**
   * Re-reads the setting and installs or removes the command patches to match. The settings tab calls it when the
   * setting changes.
   */
  public refresh(): void {
    if (!this._loaded || !this.isEnabledProvider()) {
      this.deactivate();
      return;
    }

    if (!this.activeComponent) {
      this.activate();
    }
  }

  /**
   * Shows the offer: Replace the built-in feature, Disable the built-in feature, or Keep both. A settings button calls
   * it; the component also shows it once by itself.
   */
  public showOffer(): void {
    const message = createFragmentWithCodeBlocks(t(($) => $.obsidianLib.coreCommandReplacement.notice, {
      featureName: this.featureName,
      pluginName: asCodeBlock(this.pluginName)
    }));

    const fragment = createFragment((fragmentEl) => {
      fragmentEl.createDiv().append(message);
      const buttonsEl = fragmentEl.createDiv({
        cls: [CssClass.LibraryName, CssClass.PluginSuggestionNoticeButtons]
      });

      new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.coreCommandReplacement.replace, { featureName: this.featureName }))
        .setCta()
        .onClick(convertAsyncToSync(async () => {
          notice.hide();
          await this.turnOn();
          this.refresh();
          await this.markAnswered();
        }));

      const corePlugin = this.corePluginId === undefined ? null : this.app.internalPlugins.getPluginById(this.corePluginId);
      if (corePlugin) {
        new ButtonComponent(buttonsEl)
          .setButtonText(t(($) => $.obsidianLib.coreCommandReplacement.disable, { featureName: this.featureName }))
          .onClick(convertAsyncToSync(async () => {
            notice.hide();
            corePlugin.disable(true);
            await this.markAnswered();
          }));
      }

      new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.coreCommandReplacement.keepBoth))
        .onClick(convertAsyncToSync(async () => {
          notice.hide();
          await this.markAnswered();
        }));
    });

    const notice = this.pluginNoticeComponent.showNotice(fragment, { shouldHideOnClick: false });
  }

  private activate(): void {
    const owners = getOwners();
    const ownedReplacements = new Map<string, string>();

    for (const { coreCommandId, pluginCommandId } of this.replacements) {
      const owner = owners.get(coreCommandId);
      if (owner && owner.pluginId !== this.pluginId) {
        this.pluginNoticeComponent.showNotice(createFragmentWithCodeBlocks(t(($) => $.obsidianLib.coreCommandReplacement.conflict, {
          coreCommandId: asCodeBlock(coreCommandId),
          ownerPluginName: asCodeBlock(owner.pluginName),
          pluginName: asCodeBlock(this.pluginName)
        })));
        continue;
      }

      owners.set(coreCommandId, { pluginId: this.pluginId, pluginName: this.pluginName });
      ownedReplacements.set(coreCommandId, `${this.pluginId}:${pluginCommandId}`);
    }

    const component = new MonkeyAroundComponent();
    component.load();
    this.activeComponent = component;

    component.register(() => {
      // Only this component recorded these ids, and no other plugin records an owned id.
      for (const coreCommandId of ownedReplacements.keys()) {
        owners.delete(coreCommandId);
      }
    });

    // eslint-disable-next-line obsidian-dev-toolkit/prefer-core-command-replacement-component -- This component is the replacement the rule points to.
    component.registerMethodPatch({
      $object: this.app.commands,
      methodName: 'findCommand',
      patchHandler: ({ fallback, originalArguments: [commandId], originalMethodBound }) => {
        const pluginCommandId = ownedReplacements.get(commandId);
        return (pluginCommandId === undefined ? undefined : originalMethodBound(pluginCommandId)) ?? fallback();
      }
    });

    // eslint-disable-next-line obsidian-dev-toolkit/prefer-core-command-replacement-component -- This component is the replacement the rule points to.
    component.registerMethodPatch({
      $object: this.app.commands,
      methodName: 'listCommands',
      patchHandler: ({ fallback }) => {
        const commands = fallback();
        const listedIds = new Set(commands.map((command: Command) => command.id));
        return commands.filter((command: Command) => {
          const pluginCommandId = ownedReplacements.get(command.id);
          return pluginCommandId === undefined || !listedIds.has(pluginCommandId);
        });
      }
    });

    if (this.onActivate) {
      invokeAsyncSafely(this.onActivate);
    }
  }

  private deactivate(): void {
    if (!this.activeComponent) {
      return;
    }

    this.activeComponent.unload();
    this.activeComponent = null;

    if (this.onDeactivate) {
      invokeAsyncSafely(this.onDeactivate);
    }
  }

  private getCoreCommandName(coreCommandId: string): string {
    // Read as an own property: `commands` is a plain record, and an absent id must not reach its prototype.
    const command = Object.getOwnPropertyDescriptor(this.app.commands.commands, coreCommandId)?.value as Command | undefined;
    return command?.name ?? coreCommandId;
  }

  private async markAnswered(): Promise<void> {
    const pluginSettingsComponent = this.pluginSettingsComponentProvider();
    const record = parseCoreCommandReplacementRecord(pluginSettingsComponent.getLibraryRecordValue(CORE_COMMAND_REPLACEMENT_RECORD_KEY));
    await pluginSettingsComponent.setLibraryRecordValue(
      CORE_COMMAND_REPLACEMENT_RECORD_KEY,
      {
        ...record,
        [this.replacementId]: { ...record[this.replacementId], isAnswered: true }
      } satisfies CoreCommandReplacementRecord
    );
  }

  private async offerIfNeeded(): Promise<void> {
    const pluginSettingsComponent = this.pluginSettingsComponentProvider();
    await pluginSettingsComponent.whenLoadedFromFile();
    if (this.isUnloaded() || this.isEnabledProvider()) {
      return;
    }

    const record = parseCoreCommandReplacementRecord(pluginSettingsComponent.getLibraryRecordValue(CORE_COMMAND_REPLACEMENT_RECORD_KEY));
    if (record[this.replacementId]?.isAnswered) {
      return;
    }

    // For a core plugin, `CorePluginToggleComponent` calls this only while the core plugin is enabled.
    this.showOffer();
  }
}

/**
 * Parses a stored replacement record, dropping anything malformed.
 *
 * @param value - The stored value.
 * @returns The record.
 */
export function parseCoreCommandReplacementRecord(value: unknown): CoreCommandReplacementRecord {
  const record: Record<string, CoreCommandReplacementRecordEntry> = {};
  if (typeof value !== 'object' || value === null) {
    return record;
  }

  for (const [replacementId, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const isAnswered = (entry as Record<string, unknown>)['isAnswered'];
    record[replacementId] = typeof isAnswered === 'boolean' ? { isAnswered } : {};
  }

  return record;
}

function getOwners(): Map<string, CoreCommandReplacementOwner> {
  return getObsidianLibState(CORE_COMMAND_REPLACEMENT_OWNERS_STATE_KEY, new Map<string, CoreCommandReplacementOwner>()).value;
}
