/**
 * @file
 *
 * Component that tells a new user, once, that the plugin does nothing yet, and offers to change that.
 *
 * It is for a plugin whose defaults deliberately do nothing. It shows on a first install only:
 * `PluginSettingsComponentBase.isFirstInstall`, which needs proof that `data.json` is missing, so a file that could not
 * be read never counts. The settings component's initial load writes the default record, and that written file is what
 * makes "once" true: the next load finds settings to read. So nothing about the notice itself is stored.
 */

import type { App } from 'obsidian';

import type { NoticeButton } from '../notice-buttons.ts';
import type {
  SettingsPreset,
  SettingsPresetChange
} from '../settings-presets.ts';
import type { PluginNoticeComponent } from './plugin-notice-component.ts';
import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { appendTextOrFragmentClone } from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import {
  selectSettingsPreset,
  shouldApplySettingsPreset
} from '../modals/settings-preset-dialogs.ts';
import {
  createSettingsPresetChangeList,
  getRecommendedSettingsPreset,
  SettingsPresetError
} from '../settings-presets.ts';
import { ComponentEx } from './component-ex.ts';
import { CallbackLayoutReadyComponent } from './layout-ready-component.ts';

/**
 * The save context of a preset applied or undone from the first-run notice.
 */
export const FIRST_RUN_NOTICE_CONTEXT = 'FirstRunNoticeComponent';

/**
 * Constructor parameters for {@link FirstRunNoticeComponent}.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 */
export interface FirstRunNoticeComponentConstructorParams<PluginSettings extends object> {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * What the notice says. Pass it to name the settings that matter, or to speak to a user whose older version behaved
   * differently. Without it, the notice says that the plugin is installed and does nothing yet.
   */
  readonly message?: DocumentFragment | string | undefined;

  /**
   * The id of the plugin, whose settings tab `Go to settings` opens.
   */
  readonly pluginId: string;

  /**
   * The component the notice is shown through.
   */
  readonly pluginNoticeComponent: PluginNoticeComponent;

  /**
   * The settings component, which knows whether this is a first install and declares the presets.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<PluginSettings>;
}

/**
 * Shows a notice on a first install, with the buttons `Use recommended settings` and `Go to settings`. It stays until
 * the user acts on it or closes it.
 *
 * A plugin that declares no presets gets `Go to settings` alone. With several presets and none marked as recommended,
 * the first button asks which one to use.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 */
export class FirstRunNoticeComponent<PluginSettings extends object> extends ComponentEx {
  /**
   * The Obsidian app.
   */
  protected readonly app: App;

  /**
   * The id of the plugin.
   */
  protected readonly pluginId: string;

  /**
   * The component the notice is shown through.
   */
  protected readonly pluginNoticeComponent: PluginNoticeComponent;

  /**
   * The settings component.
   */
  protected readonly pluginSettingsComponent: PluginSettingsComponentBase<PluginSettings>;

  private isApplying = false;
  private readonly message: DocumentFragment | string | undefined;

  /**
   * Creates a new first-run notice component.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: FirstRunNoticeComponentConstructorParams<PluginSettings>) {
    super();
    this.app = params.app;
    this.message = params.message;
    this.pluginId = params.pluginId;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.pluginSettingsComponent = params.pluginSettingsComponent;
  }

  /**
   * Shows the notice once the layout is ready and the settings were read, when this is a first install.
   */
  public override onload(): void {
    this.addChild(
      new CallbackLayoutReadyComponent(this.app, async () => {
        await this.pluginSettingsComponent.whenLoadedFromFile();
        if (this.isUnloaded() || !this.pluginSettingsComponent.isFirstInstall) {
          return;
        }
        this.showFirstRunNotice();
      })
    );
  }

  private async applyRecommendedPreset(hideNotice: () => void): Promise<void> {
    const presets = this.pluginSettingsComponent.getPresets();
    const preset = getRecommendedSettingsPreset(presets) ?? await selectSettingsPreset({ app: this.app, presets });
    if (!preset) {
      return;
    }
    const isConfirmed = await this.confirmOverwrite(preset);
    if (!isConfirmed || this.isUnloaded()) {
      return;
    }

    let changes: SettingsPresetChange[];
    try {
      changes = await this.pluginSettingsComponent.applyPreset(preset, FIRST_RUN_NOTICE_CONTEXT);
    } catch (error) {
      if (!(error instanceof SettingsPresetError)) {
        throw error;
      }
      this.pluginNoticeComponent.showNotice(t(($) => $.obsidianLib.settingsPresets.refused, { message: error.message }), { shouldAutoHide: false });
      return;
    }

    hideNotice();
    if (changes.length === 0) {
      this.pluginNoticeComponent.showNotice(t(($) => $.obsidianLib.settingsPresets.nothingToChange));
      return;
    }
    this.pluginNoticeComponent.showNotice(
      createFragment((f) => {
        f.appendText(t(($) => $.obsidianLib.settingsPresets.appliedChanges));
        f.append(createSettingsPresetChangeList(changes));
      }),
      {
        shouldAutoHide: false,
        undo: {
          onUndo: async (): Promise<string> => {
            const propertyNames = await this.pluginSettingsComponent.undoPreset(FIRST_RUN_NOTICE_CONTEXT);
            return propertyNames.length > 0 ? t(($) => $.obsidianLib.settingsPresets.undone) : t(($) => $.obsidianLib.settingsPresets.nothingToUndo);
          }
        }
      }
    );
  }

  /**
   * Asks first when the preset would replace a value the user chose. On an untouched install it replaces defaults only,
   * so the button works in one click.
   *
   * @param preset - The preset.
   * @returns Whether to go on.
   */
  private async confirmOverwrite(preset: SettingsPreset<PluginSettings>): Promise<boolean> {
    const changes = this.pluginSettingsComponent.getPresetChanges(preset);
    return changes.every((change) => change.isOldValueDefault) || await shouldApplySettingsPreset({ app: this.app, changes, presetName: preset.name });
  }

  private showFirstRunNotice(): void {
    const hasPresets = this.pluginSettingsComponent.getPresets().length > 0;
    const defaultMessage = hasPresets ? t(($) => $.obsidianLib.settingsPresets.firstRun) : t(($) => $.obsidianLib.settingsPresets.firstRunNoPresets);
    const goToSettingsButton: NoticeButton = {
      onClick: (): void => {
        this.app.setting.open();
        this.app.setting.openTabById(this.pluginId);
      },
      text: t(($) => $.obsidianLib.settingsPresets.goToSettings)
    };
    const useRecommendedButton: NoticeButton = {
      isCta: true,
      onClick: async (): Promise<void> => {
        if (this.isApplying) {
          return;
        }
        this.isApplying = true;
        try {
          await this.applyRecommendedPreset(() => {
            notice.hide();
          });
        } finally {
          this.isApplying = false;
        }
      },
      // The notice is shown once, so it stays while the user can still back out of a dialog.
      shouldHideNotice: false,
      text: t(($) => $.obsidianLib.settingsPresets.useRecommended)
    };

    const notice = this.pluginNoticeComponent.showNotice(
      createFragment((f) => {
        appendTextOrFragmentClone(f.createDiv(), this.message ?? defaultMessage);
      }),
      {
        buttons: hasPresets ? [useRecommendedButton, goToSettingsButton] : [goToSettingsButton],
        shouldHideOnClick: false
      }
    );
  }
}
