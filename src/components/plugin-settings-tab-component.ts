/**
 * @file
 *
 * Component that registers a plugin settings tab with Obsidian, and the command switches that come with it.
 */

import type {
  Plugin,
  PluginSettingTab
} from 'obsidian';

import type { CommandHandlerComponent } from '../command-handlers/command-handler-component.ts';

import { ShowChangelogOn } from '../changelog-notice.ts';
import { PluginSettingsTabBase } from '../plugin/plugin-settings-tab.ts';
import { ChangelogNoticeComponent } from './changelog-notice-component.ts';
import { ComponentEx } from './component-ex.ts';

interface PluginSettingsTabComponentConstructorParams {
  /**
   * Builds the link the changelog notice's `What's new` button opens, for a plugin whose changelog lives elsewhere,
   * such as its documentation site. Returning `null` falls back to `CHANGELOG.md` on GitHub.
   */
  readonly changelogUrlProvider?: ((version: string) => null | string) | undefined;

  /**
   * The component that registers the plugin's commands, whose context-menu commands the command switches list.
   *
   * Without it there are no command switches, whatever {@link shouldRegisterCommandSwitches} says.
   */
  readonly commandHandlerComponent?: CommandHandlerComponent | undefined;

  /**
   * Whether the plugin's context-menu commands are grouped under one submenu entry while the user has not chosen.
   *
   * @default `true`
   */
  readonly defaultShouldAddCommandsToSubmenu?: boolean | undefined;

  /**
   * Which plugin updates show a changelog notice while the user has not chosen.
   *
   * @default {@link ShowChangelogOn.MajorAndMinorUpdates}
   */
  readonly defaultShowChangelogOn?: ShowChangelogOn | undefined;

  /**
   * The plugin's `owner/name` GitHub repository, whose `CHANGELOG.md` the changelog notice links to. Without it,
   * the repository is looked up in Obsidian's community plugin list when the user asks for the changelog.
   */
  readonly gitHubRepo?: string | undefined;
  readonly plugin: Plugin;
  readonly pluginSettingsTab: PluginSettingTab;

  /**
   * Whether to give the tab a `Commands and menus` section, where the user groups the plugin's context-menu
   * commands under one submenu entry and shows or hides each of them, and to apply those switches to the menus.
   *
   * Takes effect only with a {@link commandHandlerComponent} and a tab built on `PluginSettingsTabBase`, which
   * stores the switches. `false` leaves the tab and the menus exactly as the plugin built them.
   *
   * @default `true`
   */
  readonly shouldRegisterCommandSwitches?: boolean | undefined;

  /**
   * Whether to tell the user, once, that the plugin was updated, with a link to its changelog, and to give the tab
   * an `Updates` section with the `Show changelog on` setting that governs it.
   *
   * Takes effect only with a tab built on `PluginSettingsTabBase`, which stores the setting. `false` shows nothing
   * and leaves the tab as the plugin built it.
   *
   * @default `true`
   */
  readonly shouldShowChangelogNotice?: boolean | undefined;
}

/**
 * Wraps a {@link PluginSettingTab} and registers it with Obsidian on load.
 *
 * With a command handler component it also attaches the user's command switches: a `Commands and menus` section
 * in the tab, and the menu-time filtering and submenu grouping the command handlers apply.
 */
export class PluginSettingsTabComponent extends ComponentEx {
  /**
   * The component whose context-menu commands the command switches list, if any.
   */
  protected readonly commandHandlerComponent: CommandHandlerComponent | null;

  /**
   * Whether the commands are grouped under one submenu entry while the user has not chosen.
   */
  protected readonly defaultShouldAddCommandsToSubmenu: boolean;

  /**
   * The plugin the settings tab is registered with.
   */
  protected readonly plugin: Plugin;

  /**
   * The plugin settings tab wrapped and registered with Obsidian on load.
   */
  protected readonly pluginSettingsTab: PluginSettingTab;

  /**
   * Whether to attach the command switches.
   */
  protected readonly shouldRegisterCommandSwitches: boolean;

  /**
   * Whether to attach the changelog notice.
   */
  protected readonly shouldShowChangelogNotice: boolean;

  private readonly changelogUrlProvider: ((version: string) => null | string) | undefined;
  private readonly defaultShowChangelogOn: ShowChangelogOn;
  private readonly gitHubRepo: string | undefined;
  private isSettingTabAdded = false;

  /**
   * Creates a new plugin settings tab component.
   *
   * @param params - The plugin settings tab component constructor parameters.
   */
  public constructor(params: PluginSettingsTabComponentConstructorParams) {
    super();
    this.plugin = params.plugin;
    this.pluginSettingsTab = params.pluginSettingsTab;
    this.commandHandlerComponent = params.commandHandlerComponent ?? null;
    this.defaultShouldAddCommandsToSubmenu = params.defaultShouldAddCommandsToSubmenu ?? true;
    this.shouldRegisterCommandSwitches = params.shouldRegisterCommandSwitches ?? true;
    this.shouldShowChangelogNotice = params.shouldShowChangelogNotice ?? true;
    this.defaultShowChangelogOn = params.defaultShowChangelogOn ?? ShowChangelogOn.MajorAndMinorUpdates;
    this.gitHubRepo = params.gitHubRepo;
    this.changelogUrlProvider = params.changelogUrlProvider;
  }

  /**
   * Attaches the command switches and the changelog notice, when they apply, then registers the settings tab with
   * Obsidian.
   *
   * They are attached first because Obsidian builds the tab's setting definitions as the tab is added, to index
   * them for search.
   *
   * The tab is added through `app.setting` rather than `Plugin.addSettingTab`, because Obsidian `1.15.1` registers
   * that method's removal on the PLUGIN, so it runs only when the whole plugin unloads. This component lives on the
   * gated feature surface, which a plugin gate unloads and loads again while the plugin stays loaded, and each cycle
   * then added one more copy of the tab to the settings sidebar. It sets `plugin.settingTab` the way that method
   * does. Where the app has no `setting` member, as in an `obsidian-test-mocks` app, it falls back to
   * `Plugin.addSettingTab`.
   */
  public override onload(): void {
    this.attachCommandSwitches();
    this.attachChangelogNotice();

    const app = this.plugin.app;
    if (!('setting' in app)) {
      this.plugin.addSettingTab(this.pluginSettingsTab);
      return;
    }

    this.plugin.settingTab = this.pluginSettingsTab;
    app.setting.addSettingTab(this.pluginSettingsTab);
    this.isSettingTabAdded = true;
  }

  /**
   * Removes the settings tab it added, detaches the command switches, so the menus fall back to the plugin's plain
   * registrations, and detaches the changelog notice section.
   */
  public override onunload(): void {
    this.removeSettingTab();
    if (this.pluginSettingsTab instanceof PluginSettingsTabBase) {
      this.pluginSettingsTab.detachCommandSwitches();
      this.pluginSettingsTab.detachChangelogNotice();
    }
    this.commandHandlerComponent?.setCommandSwitches(null);
  }

  private attachChangelogNotice(): void {
    if (!this.shouldShowChangelogNotice || !(this.pluginSettingsTab instanceof PluginSettingsTabBase)) {
      return;
    }

    this.addChild(
      new ChangelogNoticeComponent({
        app: this.plugin.app,
        changelogNoticeController: this.pluginSettingsTab.attachChangelogNotice({
          changelogUrlProvider: this.changelogUrlProvider,
          defaultShowChangelogOn: this.defaultShowChangelogOn,
          gitHubRepo: this.gitHubRepo
        }),
        changelogUrlProvider: this.changelogUrlProvider,
        gitHubRepo: this.gitHubRepo,
        manifest: this.plugin.manifest
      })
    );
  }

  private attachCommandSwitches(): void {
    if (!this.shouldRegisterCommandSwitches || !this.commandHandlerComponent || !(this.pluginSettingsTab instanceof PluginSettingsTabBase)) {
      return;
    }

    this.commandHandlerComponent.setCommandSwitches(this.pluginSettingsTab.attachCommandSwitches({
      commandHandlerComponent: this.commandHandlerComponent,
      defaultShouldAddCommandsToSubmenu: this.defaultShouldAddCommandsToSubmenu
    }));
  }

  private removeSettingTab(): void {
    if (!this.isSettingTabAdded) {
      return;
    }

    this.isSettingTabAdded = false;
    this.plugin.app.setting.removeSettingTab(this.pluginSettingsTab);

    if (this.plugin.settingTab === this.pluginSettingsTab) {
      delete this.plugin.settingTab;
    }
  }
}
