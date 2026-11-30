/**
 * @file
 *
 * Component that tells the user, once, that the plugin was updated, with a link to what changed.
 *
 * On load it compares the plugin's version with the one recorded at the previous load. A qualifying update, per
 * the user's `Show changelog on` setting, queues a notice that is batched with every other plugin updated at the
 * same time (see `changelog-notice-batch.ts`), so a startup after a bulk update shows one notice, never a modal.
 * A first install, and the first load of a plugin that just adopted this component, record the version only.
 */

import type {
  App,
  PluginManifest
} from 'obsidian';

import type { ChangelogNoticeController } from '../plugin/changelog-notice-controller.ts';

import { queueChangelogNotice } from '../changelog-notice-batch.ts';
import {
  getGitHubChangelogUrl,
  shouldShowChangelog,
  ShowChangelogOn
} from '../changelog-notice.ts';
import { getCommunityPluginRepo } from '../community-plugins.ts';
import { ComponentEx } from './component-ex.ts';
import { CallbackLayoutReadyComponent } from './layout-ready-component.ts';

/**
 * Parameters for the {@link ChangelogNoticeComponent} constructor.
 */
export interface ChangelogNoticeComponentConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The state: the version recorded at the previous load, and the user's setting.
   */
  readonly changelogNoticeController: ChangelogNoticeController;

  /**
   * Builds the link the notice's `What's new` button opens, for a plugin whose changelog lives elsewhere, such as
   * its documentation site.
   *
   * @param version - The version the plugin updated to.
   * @returns The URL, or `null` to fall back to `CHANGELOG.md` on GitHub.
   */
  readonly changelogUrlProvider?: ((version: string) => null | string) | undefined;

  /**
   * The plugin's `owner/name` GitHub repository, whose `CHANGELOG.md` the notice links to.
   *
   * Without it, the repository is looked up in Obsidian's community plugin list when the user asks for the
   * changelog.
   */
  readonly gitHubRepo?: string | undefined;

  /**
   * The plugin's manifest, which names the plugin and its current version.
   */
  readonly manifest: PluginManifest;
}

/**
 * Shows a changelog notice after a plugin update, when the user's `Show changelog on` setting allows it.
 */
export class ChangelogNoticeComponent extends ComponentEx {
  /**
   * The Obsidian app instance.
   */
  protected readonly app: App;

  /**
   * The state: the version recorded at the previous load, and the user's setting.
   */
  protected readonly changelogNoticeController: ChangelogNoticeController;

  /**
   * The plugin's manifest.
   */
  protected readonly manifest: PluginManifest;

  private readonly changelogUrlProvider: ((version: string) => null | string) | null;
  private readonly gitHubRepo: null | string;

  /**
   * Creates the component.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: ChangelogNoticeComponentConstructorParams) {
    super();
    this.app = params.app;
    this.changelogNoticeController = params.changelogNoticeController;
    this.manifest = params.manifest;
    this.changelogUrlProvider = params.changelogUrlProvider ?? null;
    this.gitHubRepo = params.gitHubRepo ?? null;
  }

  /**
   * Checks for an update once the layout is ready AND the plugin's settings have been read from disk.
   */
  public override onload(): void {
    this.addChild(
      new CallbackLayoutReadyComponent(this.app, async () => {
        await this.changelogNoticeController.whenLoaded();
        if (this.isUnloaded()) {
          return;
        }

        await this.checkForUpdate();
      })
    );
  }

  /**
   * Records the current version and queues the notice when the update qualifies.
   *
   * @returns A {@link Promise} that resolves once the version is recorded.
   */
  protected async checkForUpdate(): Promise<void> {
    const previousVersion = this.changelogNoticeController.lastSeenVersion;
    const currentVersion = this.manifest.version;
    await this.changelogNoticeController.setLastSeenVersion(currentVersion);

    if (
      previousVersion === null
      || !shouldShowChangelog({ currentVersion, previousVersion, showChangelogOn: this.changelogNoticeController.showChangelogOn })
    ) {
      return;
    }

    const dequeue = queueChangelogNotice({
      neverShowAgain: async () => {
        await this.changelogNoticeController.setShowChangelogOn(ShowChangelogOn.Never);
      },
      openChangelog: async () => {
        window.open(await this.getChangelogUrl(currentVersion), '_blank');
      },
      pluginId: this.manifest.id,
      pluginName: this.manifest.name,
      version: currentVersion
    });
    this.register(dequeue);
  }

  /**
   * Builds the link to the changelog of a version: the caller's provider, else `CHANGELOG.md` on GitHub, else the
   * plugin's page in Obsidian's community plugin browser.
   *
   * @param version - The version.
   * @returns A {@link Promise} that resolves to the URL.
   */
  protected async getChangelogUrl(version: string): Promise<string> {
    const providedUrl = this.changelogUrlProvider?.(version) ?? null;
    if (providedUrl !== null) {
      return providedUrl;
    }

    // Offline, or with the plugin list unreachable, the community page is still a useful answer.
    const gitHubRepo = this.gitHubRepo ?? await getCommunityPluginRepo(this.manifest.id).catch(() => null);
    return gitHubRepo === null ? `obsidian://show-plugin?id=${encodeURIComponent(this.manifest.id)}` : getGitHubChangelogUrl({ gitHubRepo, version });
  }
}
