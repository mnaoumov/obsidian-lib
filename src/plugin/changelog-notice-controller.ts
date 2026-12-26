/**
 * @file
 *
 * Reads and writes the changelog notice state, stored in the plugin's `data.json` beside its own settings.
 */

import type {
  ChangelogNoticeRecord,
  ShowChangelogOn
} from '../changelog-notice.ts';
import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

import {
  CHANGELOG_NOTICE_RECORD_KEY,
  parseChangelogNoticeRecord
} from '../changelog-notice.ts';

/**
 * Parameters for {@link ChangelogNoticeController}.
 */
export interface ChangelogNoticeControllerConstructorParams {
  /**
   * Which updates show a changelog notice while the user has not chosen.
   */
  readonly defaultShowChangelogOn: ShowChangelogOn;

  /**
   * The settings component whose `data.json` stores the state.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;
}

// Shared by every controller of one plugin: the settings tab and the release notes component build their own. The
// settings component is what they have in common.
const releaseNotesOpeners = new WeakMap<PluginSettingsComponentBase<object>, () => Promise<void>>();

/**
 * The changelog notice state: the plugin version the user last ran, and the `Show changelog on` setting.
 */
export class ChangelogNoticeController {
  /**
   * The plugin version the user last ran, or `null` before the first recorded load.
   *
   * @returns The version.
   */
  public get lastSeenVersion(): null | string {
    return this.record.lastSeenVersion ?? null;
  }

  /**
   * Opens the plugin's own release notes, or `null` while it has none.
   *
   * @returns The function.
   */
  public get releaseNotesOpener(): (() => Promise<void>) | null {
    return releaseNotesOpeners.get(this.pluginSettingsComponent) ?? null;
  }

  /**
   * Which updates show a changelog notice: the user's choice, else the plugin's default.
   *
   * @returns The setting.
   */
  public get showChangelogOn(): ShowChangelogOn {
    return this.record.showChangelogOn ?? this.defaultShowChangelogOn;
  }

  private readonly defaultShowChangelogOn: ShowChangelogOn;
  private readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;

  private get record(): ChangelogNoticeRecord {
    return parseChangelogNoticeRecord(this.pluginSettingsComponent.getLibraryRecordValue(CHANGELOG_NOTICE_RECORD_KEY));
  }

  /**
   * Creates the controller.
   *
   * @param params - The parameters.
   */
  public constructor(params: ChangelogNoticeControllerConstructorParams) {
    this.defaultShowChangelogOn = params.defaultShowChangelogOn;
    this.pluginSettingsComponent = params.pluginSettingsComponent;
  }

  /**
   * Records the version the plugin runs now, when it differs from the last one recorded.
   *
   * @param version - The version.
   * @returns A {@link Promise} that resolves when the state is saved.
   */
  public async setLastSeenVersion(version: string): Promise<void> {
    if (this.record.lastSeenVersion === version) {
      return;
    }
    await this.save({ ...this.record, lastSeenVersion: version });
  }

  /**
   * Sets how the plugin's own release notes are opened, for the settings tab to offer them again after the notice that
   * announced them is gone.
   *
   * @param releaseNotesOpener - The function, or `null` when the notes can no longer be opened.
   */
  public setReleaseNotesOpener(releaseNotesOpener: (() => Promise<void>) | null): void {
    if (releaseNotesOpener) {
      releaseNotesOpeners.set(this.pluginSettingsComponent, releaseNotesOpener);
    } else {
      releaseNotesOpeners.delete(this.pluginSettingsComponent);
    }
  }

  /**
   * Sets which updates show a changelog notice. The choice is stored even when it equals the plugin's default, so
   * a later release that changes the default does not change what the user chose.
   *
   * @param showChangelogOn - The setting.
   * @returns A {@link Promise} that resolves when the state is saved.
   */
  public async setShowChangelogOn(showChangelogOn: ShowChangelogOn): Promise<void> {
    await this.save({ ...this.record, showChangelogOn });
  }

  /**
   * Waits until the plugin's settings, which hold the state, have been read from `data.json`.
   *
   * @returns A {@link Promise} that resolves once the settings have loaded.
   */
  public async whenLoaded(): Promise<void> {
    await this.pluginSettingsComponent.whenLoadedFromFile();
  }

  private async save(record: ChangelogNoticeRecord): Promise<void> {
    await this.pluginSettingsComponent.setLibraryRecordValue(CHANGELOG_NOTICE_RECORD_KEY, parseChangelogNoticeRecord(record));
  }
}
