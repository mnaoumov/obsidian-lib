/**
 * @file
 *
 * Component that announces a plugin's hand-written release notes once, in the batched update notice.
 *
 * It never opens a window over the workspace by itself. The notes the user has not seen yet are announced as the
 * plugin's entry in the notice every updated plugin shares (see `changelog-notice-batch.ts`), in place of the plain
 * changelog entry, and only that entry's `What's new` button opens them: the latest note in full, the earlier ones
 * collapsed under it, and a link to the changelog. That notice hides by itself, so the `Updates` section of the
 * plugin's settings tab opens all the notes again.
 *
 * The user's `Show changelog on` setting silences them only when it is `Never`, because a setting that moved, which is
 * what such a note usually announces, can ship in any release. The setting is read from the record the host's settings
 * component keeps, the same one `ChangelogNoticeComponent` uses. A first install announces nothing.
 *
 * It also owns the wait every plugin needs. The notes already shown are stored in the host's settings, and
 * the host's settings component is a SIBLING whose own async load is still in flight when the plugin is
 * enabled after the layout is ready. Reading the list then sees the default empty one and shows every note
 * again, on every start. See {@link PluginSettingsComponentBase.whenLoadedFromFile}.
 */

import type {
  App,
  PluginManifest
} from 'obsidian';
import type { Promisable } from 'type-fest';

import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { compareVersions } from 'compare-versions';

import type { PluginSettingsComponentBase } from './plugin-settings-component.ts';

import { queueChangelogNotice } from '../changelog-notice-batch.ts';
import {
  getChangelogUrl,
  ShowChangelogOn
} from '../changelog-notice.ts';
import {
  asCodeBlock,
  createFragmentWithCodeBlocks
} from '../html-element.ts';
import { t } from '../i18n/i18n.ts';
import { alert } from '../modals/alert.ts';
import { ChangelogNoticeController } from '../plugin/changelog-notice-controller.ts';
import { ComponentEx } from './component-ex.ts';
import { CallbackLayoutReadyComponent } from './layout-ready-component.ts';

/**
 * Release notes, keyed by the semantic version that introduced each one.
 */
export type ReleaseNotes = Readonly<Record<string, DocumentFragment>>;

/**
 * Parameters for the {@link ReleaseNotesComponent} constructor.
 */
export interface ReleaseNotesComponentConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * Builds the link to the full changelog, for a plugin whose changelog lives elsewhere, such as its documentation
   * site. Returning `null` falls back to `CHANGELOG.md` on GitHub.
   */
  readonly changelogUrlProvider?: ((version: string) => null | string) | undefined;

  /**
   * Which updates show a changelog notice while the user has not chosen. Pass the value given to
   * `PluginSettingsTabComponent`, if any.
   *
   * @default {@link ShowChangelogOn.MajorAndMinorUpdates}
   */
  readonly defaultShowChangelogOn?: ShowChangelogOn | undefined;

  /**
   * Returns the versions whose notes the user has already seen.
   *
   * Storage belongs to the host plugin, typically as one of its settings, because this component has no
   * `data.json` of its own and the list has to outlive a reload.
   *
   * Only ever called once {@link pluginSettingsComponent} reports its settings loaded, so an implementation
   * that reads a setting reads the stored value rather than its default.
   *
   * @returns The versions already shown.
   */
  readonly getShownReleaseNoteVersions: () => readonly string[];

  /**
   * The plugin's `owner/name` GitHub repository, whose `CHANGELOG.md` the notes link to. Without it, the repository is
   * looked up in Obsidian's community plugin list when the user asks for the changelog.
   */
  readonly gitHubRepo?: string | undefined;

  /**
   * The plugin's manifest, which names the plugin and its current version.
   */
  readonly manifest: PluginManifest;

  /**
   * The settings component holding whatever {@link getShownReleaseNoteVersions} reads, and the user's
   * `Show changelog on` setting.
   *
   * Taken as a whole component rather than as a bare "ready" flag, so the host cannot forget to wire the
   * wait.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;

  /**
   * Builds the release notes.
   *
   * Called at layout ready rather than at construction, so the fragments are built only when they may be
   * shown, and a localized string is read after the host's translations are set up. Called again each time the user
   * opens the notes from the settings tab, so it must build new fragments on every call.
   *
   * Every key must be a valid semantic version. The notes are shown newest first, whatever order the keys were
   * written in.
   *
   * @returns The release notes.
   */
  readonly releaseNotesProvider: () => ReleaseNotes;

  /**
   * Records the versions whose notes the user has now been told about.
   *
   * Called before the notes are announced, with the full list: the versions already shown followed by the ones
   * about to be, in ascending order. It is also called when they are not announced because this is a first install or
   * the user's `Show changelog on` setting is `Never`.
   *
   * @param versions - The versions shown.
   * @returns A {@link Promise} that resolves once the list is persisted.
   */
  readonly setShownReleaseNoteVersions: (versions: readonly string[]) => Promisable<void>;

  /**
   * Decides whether the release notes may be announced now.
   *
   * Called on every start, before anything else is read, whatever the user's `Show changelog on` setting says.
   *
   * When it returns `false`, nothing is announced and nothing is recorded, so the notes are announced at a later
   * start once it returns `true`. Use it when the notes only make sense while some feature is on.
   *
   * @returns `true` when the notes may be announced.
   * @default Always `true`.
   */
  readonly shouldShowReleaseNotes?: () => Promisable<boolean>;
}

/**
 * Announces a plugin's release notes that the user has not seen yet in the batched update notice, once the workspace
 * layout is ready.
 */
export class ReleaseNotesComponent extends ComponentEx {
  /**
   * The Obsidian app instance.
   */
  protected readonly app: App;

  /**
   * The user's `Show changelog on` setting.
   */
  protected readonly changelogNoticeController: ChangelogNoticeController;

  /**
   * The plugin's manifest.
   */
  protected readonly manifest: PluginManifest;

  /**
   * The settings component whose load is awaited before the shown versions are read.
   */
  protected readonly pluginSettingsComponent: PluginSettingsComponentBase<object>;

  private readonly changelogUrlProvider: ((version: string) => null | string) | undefined;
  private readonly getShownReleaseNoteVersions: () => readonly string[];
  private readonly gitHubRepo: string | undefined;
  private readonly releaseNotesProvider: () => ReleaseNotes;
  private readonly setShownReleaseNoteVersions: (versions: readonly string[]) => Promisable<void>;
  private readonly shouldShowReleaseNotes: () => Promisable<boolean>;

  /**
   * Creates an instance of {@link ReleaseNotesComponent}.
   *
   * @param params - The constructor parameters.
   */
  public constructor(params: ReleaseNotesComponentConstructorParams) {
    super();
    this.app = params.app;
    this.changelogNoticeController = new ChangelogNoticeController({
      defaultShowChangelogOn: params.defaultShowChangelogOn ?? ShowChangelogOn.MajorAndMinorUpdates,
      pluginSettingsComponent: params.pluginSettingsComponent
    });
    this.changelogUrlProvider = params.changelogUrlProvider;
    this.getShownReleaseNoteVersions = params.getShownReleaseNoteVersions;
    this.gitHubRepo = params.gitHubRepo;
    this.manifest = params.manifest;
    this.pluginSettingsComponent = params.pluginSettingsComponent;
    this.releaseNotesProvider = params.releaseNotesProvider;
    this.setShownReleaseNoteVersions = params.setShownReleaseNoteVersions;
    this.shouldShowReleaseNotes = params.shouldShowReleaseNotes ?? ((): boolean => true);
  }

  /**
   * Loads the component, announcing the unseen release notes once the layout is ready AND the host's settings
   * have been read from disk.
   */
  public override onload(): void {
    this.addChild(
      new CallbackLayoutReadyComponent(this.app, async () => {
        await this.pluginSettingsComponent.whenLoadedFromFile();
        if (this.isUnloaded()) {
          return;
        }

        await this.announceUnseenReleaseNotes();
      })
    );
  }

  /**
   * Announces the release notes the user has not seen yet in the batched update notice, and records them as seen.
   *
   * Does nothing when {@link ReleaseNotesComponentConstructorParams.shouldShowReleaseNotes} declines, or when
   * every note has been shown already. Records without announcing on a first install, where no note is news, and while
   * the user's `Show changelog on` setting is `Never`.
   *
   * @returns A {@link Promise} that resolves once the notes are recorded and queued for the notice.
   */
  protected async announceUnseenReleaseNotes(): Promise<void> {
    if (!await this.shouldShowReleaseNotes()) {
      return;
    }

    const shownVersions = this.getShownReleaseNoteVersions();
    const shownVersionSet = new Set(shownVersions);
    const releaseNotes = this.getSortedReleaseNotes();
    const unseenReleaseNotes = releaseNotes.filter(([version]) => !shownVersionSet.has(version));

    if (releaseNotes.length > 0) {
      this.changelogNoticeController.setReleaseNotesOpener(async () => {
        // Built again for every opening, because a modal takes the fragments' content away.
        await this.showReleaseNotes(this.getSortedReleaseNotes().reverse());
      });
      this.register(() => {
        this.changelogNoticeController.setReleaseNotesOpener(null);
      });
    }

    if (unseenReleaseNotes.length === 0) {
      return;
    }

    // Recorded before the notes are announced, so a user who reloads without dismissing the notice is not shown it again.
    await this.setShownReleaseNoteVersions([...shownVersions, ...unseenReleaseNotes.map(([version]) => version)]);

    if (this.isUnloaded() || this.pluginSettingsComponent.isFirstInstall || this.changelogNoticeController.showChangelogOn === ShowChangelogOn.Never) {
      return;
    }

    const dequeue = queueChangelogNotice({
      hasReleaseNotes: true,
      neverShowAgain: async () => {
        await this.changelogNoticeController.setShowChangelogOn(ShowChangelogOn.Never);
      },
      openChangelog: async () => {
        await this.showReleaseNotes([...unseenReleaseNotes].reverse());
      },
      pluginId: this.manifest.id,
      pluginName: this.manifest.name,
      version: this.manifest.version
    });
    this.register(dequeue);
  }

  /**
   * Opens the release notes in a modal: the first one in full, the others collapsed under it, then a link to the
   * changelog.
   *
   * @param releaseNotes - The versions and their notes, newest first.
   * @returns A {@link Promise} that resolves once the modal is closed.
   */
  protected async showReleaseNotes(releaseNotes: readonly (readonly [version: string, releaseNote: DocumentFragment])[]): Promise<void> {
    const message = createFragment();
    for (const [index, [version, releaseNote]] of releaseNotes.entries()) {
      if (index === 0) {
        message.createEl('h3', { text: version });
        message.append(releaseNote);
        continue;
      }

      const detailsEl = message.createEl('details');
      detailsEl.createEl('summary', { text: version });
      detailsEl.append(releaseNote);
    }

    // The URL may need a network lookup, so it is resolved on the click rather than before the modal opens.
    const changelogLinkEl = message.createDiv().createEl('a', { href: '#', text: t(($) => $.obsidianLib.releaseNotes.fullChangelog) });
    changelogLinkEl.addEventListener('click', ($event) => {
      $event.preventDefault();
      invokeAsyncSafely(async () => {
        const url = await getChangelogUrl({
          changelogUrlProvider: this.changelogUrlProvider,
          gitHubRepo: this.gitHubRepo,
          pluginId: this.manifest.id,
          version: this.manifest.version
        });
        window.open(url, '_blank');
      });
    });

    await alert({
      app: this.app,
      message,
      title: createFragmentWithCodeBlocks(t(($) => $.obsidianLib.releaseNotes.title, { pluginName: asCodeBlock(this.manifest.name) }))
    });
  }

  private getSortedReleaseNotes(): [version: string, releaseNote: DocumentFragment][] {
    return Object.entries(this.releaseNotesProvider()).sort(([version1], [version2]) => compareVersions(version1, version2));
  }
}
