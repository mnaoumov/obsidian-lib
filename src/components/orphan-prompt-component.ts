/**
 * @file
 *
 * Component that offers to disable or uninstall a provider plugin once the last plugin that depends on it has gone.
 *
 * A plugin a user installed only because another plugin declared it as a mandatory dependency has no reason to stay
 * once that other plugin is disabled or uninstalled, and nothing in Obsidian says so: the provider just keeps running,
 * and the user meets it months later in their plugin list with no idea why it is there. So the provider asks, once,
 * at the moment its last dependent goes: Disable, Uninstall, or Keep. Keep is stored in the provider's `data.json`,
 * which is per vault, so the offer never comes back in that vault. A provider that is useful on its own opts out
 * through `isUsefulWithoutDependents`, and then this component does nothing at all.
 *
 * Who depends on the provider is learned from the other end, because Obsidian's manifest format has no dependency
 * field: every plugin built on this library lists its mandatory dependencies in `dependencyPluginIds` of the
 * `obsidian-lib:plugin-loaded` broadcast. A dependent finishes loading only after the provider has published its API,
 * so this component, which `PluginBase` adds before its gate, hears every dependent of the session.
 *
 * Whether a dependent is still there is read from the manifests, never inferred from the order of the broadcasts
 * (L25): on every `app.plugins` `changed`, which Obsidian raises after every enable, disable, install and uninstall, a
 * dependent counts while it is enabled and loaded, the same test the gate applies to a dependency. So a dependent whose
 * own gate closed because the provider reloaded still counts, and a dependent that was disabled stops counting whether
 * it announced its departure or not.
 */

import type { App } from 'obsidian';

import { convertAsyncToSync } from '@mnaoumov/typescript-lib/async';
import { ButtonComponent } from 'obsidian';

import type { PluginLifecycleEventPayload } from '../plugin/plugin-lifecycle-events.ts';
import type { PluginNoticeComponent } from './plugin-notice-component.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { CssClass } from '../css-class.ts';
import {
  asCodeBlock,
  createFragmentWithCodeBlocks
} from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import {
  getInstalledPluginState,
  InstalledPluginState
} from '../plugin/plugin-install-state.ts';
import { PLUGINS_CHANGED_EVENT_NAME } from '../plugin/plugin-instance.ts';
import { PLUGIN_LOADED_EVENT_NAME } from '../plugin/plugin-lifecycle-events.ts';
import { ComponentEx } from './component-ex.ts';

/**
 * Parameters for the {@link OrphanPromptComponent} constructor.
 */
export interface OrphanPromptComponentConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Whether the plugin is useful without any plugin depending on it. `true` turns the offer off.
   */
  readonly isUsefulWithoutDependents: boolean;

  /**
   * The provider plugin's `manifest.id`.
   */
  readonly pluginId: string;

  /**
   * The provider plugin's `manifest.name`, for display.
   */
  readonly pluginName: string;

  /**
   * The notice component of the provider plugin, which shows the offer.
   */
  readonly pluginNoticeComponent: PluginNoticeComponent;

  /**
   * Provides the provider plugin's settings component, whose `data.json` stores the answer.
   *
   * A provider rather than the component itself, because a plugin replaces its settings component while it loads,
   * after this component was built. It is read when the offer is decided.
   *
   * @returns The settings component.
   */
  readonly pluginSettingsComponentProvider: () => OrphanPromptSettingsComponent;
}

/**
 * The stored form of the user's answer, kept under {@link ORPHAN_PROMPT_RECORD_KEY} of the library's reserved
 * `data.json` record.
 *
 * A wire format between plugin versions and devices: fields are only ever added, and an absent field means the
 * default.
 */
export interface OrphanPromptRecord {
  /**
   * Whether the user chose to keep the plugin after its last dependent went. `true` silences the offer in this vault.
   */
  readonly isKept?: boolean;
}

/**
 * The part of the settings component the orphan prompt stores its record through.
 */
export type OrphanPromptSettingsComponent = Pick<
  PluginSettingsComponentBase<object>,
  'getLibraryRecordValue' | 'setLibraryRecordValue' | 'whenLoadedFromFile'
>;

/**
 * The key of the orphan prompt record in the library's reserved `data.json` record.
 */
export const ORPHAN_PROMPT_RECORD_KEY = 'orphanPrompt';

/**
 * Offers to disable or uninstall the plugin once no plugin that depends on it runs any more.
 */
export class OrphanPromptComponent extends ComponentEx {
  private readonly app: App;
  private readonly dependentPluginNames = new Map<string, string>();
  private hasRunningDependents = false;
  private readonly isUsefulWithoutDependents: boolean;
  private readonly pluginId: string;
  private readonly pluginName: string;
  private readonly pluginNoticeComponent: PluginNoticeComponent;
  private readonly pluginSettingsComponentProvider: () => OrphanPromptSettingsComponent;

  /**
   * Creates an instance of {@link OrphanPromptComponent}.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: OrphanPromptComponentConstructorParams) {
    super();
    this.app = params.app;
    this.isUsefulWithoutDependents = params.isUsefulWithoutDependents;
    this.pluginId = params.pluginId;
    this.pluginName = params.pluginName;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.pluginSettingsComponentProvider = params.pluginSettingsComponentProvider;
  }

  /**
   * Starts listening for dependents and for plugins changing, unless the plugin is useful without dependents.
   */
  public override onload(): void {
    if (this.isUsefulWithoutDependents) {
      return;
    }

    this.registerEvent(this.app.workspace.on(PLUGIN_LOADED_EVENT_NAME, (payload: PluginLifecycleEventPayload) => {
      if (payload.pluginId === this.pluginId || !payload.dependencyPluginIds.includes(this.pluginId)) {
        return;
      }

      this.dependentPluginNames.set(payload.pluginId, payload.pluginName);
      this.hasRunningDependents = true;
    }));

    this.registerEvent(this.app.plugins.on(
      PLUGINS_CHANGED_EVENT_NAME,
      convertAsyncToSync(async () => {
        await this.checkDependents();
      })
    ));
  }

  private async checkDependents(): Promise<void> {
    if (!this.hasRunningDependents || this.isAnyDependentRunning()) {
      return;
    }

    this.hasRunningDependents = false;

    const pluginSettingsComponent = this.pluginSettingsComponentProvider();
    await pluginSettingsComponent.whenLoadedFromFile();
    if (this.isUnloaded() || this.isAnyDependentRunning() || parseOrphanPromptRecord(pluginSettingsComponent.getLibraryRecordValue(ORPHAN_PROMPT_RECORD_KEY)).isKept) {
      return;
    }

    this.showOffer(pluginSettingsComponent);
  }

  private isAnyDependentRunning(): boolean {
    return [...this.dependentPluginNames.keys()].some((pluginId) => this.isRunning(pluginId));
  }

  private isRunning(pluginId: string): boolean {
    return getInstalledPluginState({ app: this.app, pluginId }) === InstalledPluginState.Enabled && this.app.plugins.getPlugin(pluginId) !== null;
  }

  private showOffer(pluginSettingsComponent: OrphanPromptSettingsComponent): void {
    const message = createFragmentWithCodeBlocks(t(($) => $.obsidianLib.orphanPrompt.notice, {
      dependentPluginNames: [...this.dependentPluginNames.values()].map((name) => asCodeBlock(name)).join(', '),
      pluginName: asCodeBlock(this.pluginName)
    }));

    const fragment = createFragment((fragmentEl) => {
      fragmentEl.createDiv().append(message);
      const buttonsEl = fragmentEl.createDiv({
        cls: [CssClass.LibraryName, CssClass.PluginSuggestionNoticeButtons]
      });

      new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.orphanPrompt.disable))
        .setCta()
        .onClick(convertAsyncToSync(async () => {
          notice.hide();
          await this.app.plugins.disablePluginAndSave(this.pluginId);
        }));

      new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.orphanPrompt.uninstall))
        .setDestructive()
        .onClick(convertAsyncToSync(async () => {
          notice.hide();
          await this.app.plugins.uninstallPlugin(this.pluginId);
        }));

      new ButtonComponent(buttonsEl)
        .setButtonText(t(($) => $.obsidianLib.orphanPrompt.keep))
        .onClick(convertAsyncToSync(async () => {
          notice.hide();
          const record: OrphanPromptRecord = { isKept: true };
          await pluginSettingsComponent.setLibraryRecordValue(ORPHAN_PROMPT_RECORD_KEY, record);
        }));
    });

    const notice = this.pluginNoticeComponent.showNotice(fragment, { shouldHideOnClick: false });
  }
}

/**
 * Parses a stored orphan prompt record, dropping anything malformed.
 *
 * @param value - The stored value.
 * @returns The record.
 */
export function parseOrphanPromptRecord(value: unknown): OrphanPromptRecord {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  const isKept = (value as Record<string, unknown>)['isKept'];
  return typeof isKept === 'boolean' ? { isKept } : {};
}
