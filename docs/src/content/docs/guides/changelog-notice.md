---
title: Changelog Notice
description: Tell users once, after a plugin update, what changed, with a per-plugin Show changelog on setting and no modal.
---

After a plugin updates, users rarely learn what the new version brought. The changelog notice tells them, once, without getting in the way: every plugin built on this library gets it with no code of its own.

1. On load, the plugin's version is compared with the version recorded at the previous load. A first install records the version and shows nothing.
2. When the update qualifies under the user's `Show changelog on` setting, a notice says `<Plugin> updated to X.Y.Z.` with three buttons: `What's new` opens the changelog in the browser, `Close` opens nothing, and `Don't show again` sets the setting to `Never`. Each of them closes the notice, and only `Don't show again` changes the setting.
3. The notice appears after the workspace layout is ready and hides by itself after ten seconds. It stays while the mouse is over it, and its time runs only while the window is visible, so an update installed in the background is not missed. It never opens a modal over the workspace.
4. Plugins that update at the same time share one notice: it lists each of them with its own `What's new` and `Don't show again`, which answer for that plugin only and take it off the notice. One `Close` and one `Don't show any again` below the list answer for every plugin still listed. A long list scrolls, so those two stay in view. A plugin that updates while the notice is still open, as `Update all` does one plugin after another, joins it. A plugin still on a copy of this library older than the batch shows a notice of its own below it.

One plugin updated:

![An update notice for one plugin, with What's new, Close and Don't show again on one line](./images/changelog-notice/changelog-notice.png)

Two plugins updated at the same time:

![An update notice listing two plugins, each with its own What's new and Don't show again, above one Close and one Don't show any again](./images/changelog-notice/changelog-notice-batch.png)

The settings tab gains an `Updates` section with two rows. `Changelog` has a `What's new` button that opens the same thing as the notice's button at any time, so nothing is lost when the notice hides unread. For a plugin with [release notes of its own](#announce-release-notes-of-your-own), it opens all of them. `Show changelog on` chooses which updates show the notice:

| Value | Shows the notice when |
| --- | --- |
| `Never` | never |
| `Major updates` | the first number of the version changes (`1.4.2` to `2.0.0`) |
| `Major and minor updates` | the first or the second number changes (`1.4.2` to `1.5.0`); the default |
| `Every update` | any newer version is installed, fixes included |

A downgrade, a reinstall of the same version, or a version that is not semantic never shows the notice.

## Turn it on

It is on by default in the [PluginSettingsTabComponent](/obsidian-lib/api/components/plugin-settings-tab-component/PluginSettingsTabComponent/), for a tab built on `PluginSettingsTabBase`, which stores the setting. Pass the plugin's GitHub repository so the link needs no lookup:

<!-- snippet-check: context declare const plugin: import('obsidian').Plugin; -->
<!-- snippet-check: context declare const pluginSettingsTab: import('obsidian').PluginSettingTab; -->

```ts
import { PluginSettingsTabComponent } from '@mnaoumov/obsidian-lib/components/plugin-settings-tab-component';

const settingsTabComponent = new PluginSettingsTabComponent({
  gitHubRepo: 'owner/obsidian-sample-plugin',
  plugin,
  pluginSettingsTab
});
```

The options:

1. `shouldShowChangelogNotice` (default `true`): `false` shows no notice and adds no section.
2. `defaultShowChangelogOn` (default `ShowChangelogOn.MajorAndMinorUpdates`): the value used while the user has not chosen.
3. `gitHubRepo`: the `owner/name` repository whose `CHANGELOG.md` the notice links to. Without it, the repository is looked up in Obsidian's community plugin list when the user clicks `What's new`.
4. `changelogUrlProvider`: a function from the new version to a URL, for a changelog that lives elsewhere, such as the plugin's documentation site. Returning `null` falls back to GitHub.

## Announce release notes of your own

Some releases need more than a link: a setting moved, or an option the user already set now means something else. The [ReleaseNotesComponent](/obsidian-lib/api/components/release-notes-component/ReleaseNotesComponent/) announces such hand-written notes in the same notice, as the plugin's only entry, and `What's new` then opens them in a modal: the latest note the user has not seen in full, the earlier ones collapsed under it, and a `Full changelog` link. Nothing opens until the user clicks.

<!-- snippet-check: context declare const app: import('obsidian').App; -->
<!-- snippet-check: context declare const plugin: import('obsidian').Plugin; -->
<!-- snippet-check: context interface SampleSettings { releaseNotesShown: string[] } -->
<!-- snippet-check: context interface SampleSettingsComponent { readonly settings: SampleSettings; editAndSave(editor: (settings: SampleSettings) => void): Promise<void> } -->
<!-- snippet-check: context declare const pluginSettingsComponent: SampleSettingsComponent & import('@mnaoumov/obsidian-lib/components/plugin-settings-component').PluginSettingsComponentBase<object>; -->

```ts
import { ReleaseNotesComponent } from '@mnaoumov/obsidian-lib/components/release-notes-component';

const releaseNotesComponent = new ReleaseNotesComponent({
  app,
  getShownReleaseNoteVersions: () => pluginSettingsComponent.settings.releaseNotesShown,
  gitHubRepo: 'owner/obsidian-sample-plugin',
  manifest: plugin.manifest,
  pluginSettingsComponent,
  releaseNotesProvider: () => ({
    '2.0.0': createFragment((f) => {
      f.appendText('The Paths settings page moved into General.');
    })
  }),
  setShownReleaseNoteVersions: async (versions) => {
    await pluginSettingsComponent.editAndSave((settings) => {
      settings.releaseNotesShown = [...versions];
    });
  }
});
```

1. The notes are announced for every value of `Show changelog on` except `Never`, because a setting can move in any release. Under `Never` they are recorded as shown.
2. A first install, meaning no `data.json` was stored, records every note and announces none.
3. The notes are recorded when they are announced, so a reload does not repeat the notice.
4. `shouldShowReleaseNotes` is asked first, on every start. When it returns `false`, nothing is announced or recorded.
5. A plugin that passes `changelogUrlProvider` or `defaultShowChangelogOn` to `PluginSettingsTabComponent` passes the same value here.

## Where the link points

`What's new` opens the first of these that applies:

1. the URL `changelogUrlProvider` returns,
2. `https://github.com/<owner>/<name>/blob/HEAD/CHANGELOG.md#<anchor>`, deep-linked to the `## <version>` heading every release writes, with the anchor GitHub gives that heading (`1.3.1` becomes `#131`),
3. the plugin's page in Obsidian's community plugin browser, when the repository cannot be found (offline, or a plugin that is not listed).

No changelog is bundled with the plugin: updating needs the network, so the changelog is read where it already lives.

## What is stored

The state lives in the plugin's `data.json`, beside its settings, under `__obsidianLib` → `changelogNotice`: `lastSeenVersion` and, once the user chooses, `showChangelogOn`. It syncs with the plugin's settings, and a plugin's own settings class needs no key for it.

A plugin that adopts the feature in an update has no `lastSeenVersion` yet, so that first load only records the version, exactly like a first install. The first notice comes with the next qualifying update.

## Batching across plugins

Every plugin bundles its own copy of this library, so the queue lives in the shared state on `globalThis.__obsidianLib`, under `changelogNoticeBatchV1`. Each plugin queues its entry and restarts one shared two-second timer; whichever copy's timer fires shows the notice for all of them. A plugin unloaded before the notice appears takes its entry out of the queue.

A plugin whose entry comes while a changelog notice is still open joins that notice. The open notice is replaced by one that lists the plugins it still listed and the new one, by name, and its ten seconds start again. A plugin already listed is updated, not repeated. A plugin taken off the notice by its `What's new` or `Don't show again`, or a notice the user closed, does not come back. The copy that shows a notice publishes it for the others under `changelogNoticeShownV1`: a function that returns the entries still listed, and one that closes the notice. A copy of this library that does not know that key shows a notice of its own.

One plugin has one entry. When its release notes and its plain changelog notice are both queued, the release notes entry stays, whichever came first.
