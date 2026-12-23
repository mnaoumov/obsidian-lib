---
title: Community Commands
description: Give users commands for bug reports, feature requests and GitHub discussions.
---

Give users three direct routes to your plugin's community. A plugin built on `PluginBase` names its GitHub repository and gets all three commands. They open a browser page; the user reviews and submits the report or discussion on GitHub.

1. [OpenBugReportCommandHandler](/obsidian-lib/api/command-handlers/open-bug-report-command-handler/OpenBugReportCommandHandler/) adds `Report a bug` (`report-bug`, `bug` icon), prefilling the plugin version and bug-report environment, plus any [diagnostics](#bug-report-diagnostics) the user agrees to include.
2. [OpenFeatureRequestCommandHandler](/obsidian-lib/api/command-handlers/open-feature-request-command-handler/OpenFeatureRequestCommandHandler/) adds `Request a feature` (`request-feature`, `lightbulb` icon), prefilling only the plugin version.
3. [OpenDiscussionCommandHandler](/obsidian-lib/api/command-handlers/open-discussion-command-handler/OpenDiscussionCommandHandler/) adds `Start a discussion` (`start-discussion`, `messages-square` icon), selecting a discussion category.

## Turn them on in a `PluginBase` plugin

Override `getGitHubRepo()`. Nothing else is needed, and nothing is registered while it answers `null`, the default.

```ts
import type { BugReportDiagnosticSection } from '@mnaoumov/obsidian-lib/bug-report-diagnostics';

import { BugReportLogBuffer } from '@mnaoumov/obsidian-lib/bug-report-diagnostics';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';

export class AlphaPlugin extends PluginBase {
  private readonly bugReportLog = new BugReportLogBuffer({ maxEntries: 100 });

  protected override getBugReportDiagnostics(): BugReportDiagnosticSection[] {
    return [this.bugReportLog.toSection()];
  }

  protected override getGitHubRepo(): string {
    return 'owner/repo';
  }

  protected override hasDiscussions(): boolean {
    return false; // The repository has Discussions switched off.
  }

  protected override onloadImpl(): void {
    this.bugReportLog.add('Loaded');
  }
}
```

| Method | Default | Meaning |
| --- | --- | --- |
| `getGitHubRepo()` | `null` | The repository, as `owner/name`. `null` registers none of the commands. |
| `hasBugReportForm()` | `true` | Whether the repository has the bug form. `false` leaves out `Report a bug`. |
| `hasFeatureRequestForm()` | `true` | Whether the repository has the feature form. `false` leaves out `Request a feature`. |
| `hasDiscussions()` | `true` | Whether the repository has Discussions with a `q-a` category. `false` leaves out `Start a discussion`. |
| `getBugReportDiagnostics()` | `[]` | The optional [diagnostics](#bug-report-diagnostics) of a bug report, asked for each time the command runs. |

The first four are read once, before `onloadImpl` runs, and the commands stay for as long as the plugin is enabled. So a plugin that is blocked by a missing dependency, or whose `onloadImpl` threw, still offers `Report a bug`; `getBugReportDiagnostics()` is not called then, because what it reads may not exist, and the report carries the environment alone.

A plugin that already registers one of these handlers itself drops that registration when it overrides `getGitHubRepo()`, or it would register the same command id twice. A plugin that needs another option, such as a different discussion category, turns that one command off and registers its own handler as below.

The user can take each of the commands out of the command palette with the [command switches](/obsidian-lib/guides/command-switches/), which list them in a section of their own.

## Register the commands yourself

Without `PluginBase`, use `buildCommand()` with Obsidian's `addCommand`, or return the handlers from your existing `CommandHandlerComponent` registration factory.

```ts
import { OpenBugReportCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/open-bug-report-command-handler';
import { OpenDiscussionCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/open-discussion-command-handler';
import { OpenFeatureRequestCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/open-feature-request-command-handler';
import { Plugin } from 'obsidian';

export class AlphaPlugin extends Plugin {
  public override onload(): void {
    const params = { app: this.app, gitHubRepo: 'owner/repo', pluginId: this.manifest.id };
    this.addCommand(new OpenBugReportCommandHandler(params).buildCommand());
    this.addCommand(new OpenFeatureRequestCommandHandler(params).buildCommand());

    const isDiscussionsEnabled = true; // Set this to match your repository's GitHub settings.
    if (isDiscussionsEnabled) {
      this.addCommand(new OpenDiscussionCommandHandler({
        gitHubRepo: params.gitHubRepo,
        isDiscussionsEnabled
      }).buildCommand());
    }
  }
}
```

Discussions defaults to the `q-a` category slug because questions are the support route distinct from bug reports and feature requests. Pass `category: 'ideas'` or another existing category slug to override it. The handler requires `isDiscussionsEnabled` explicitly: it performs no GitHub API lookup, needs no token and works offline until the browser opens. Omit registration when Discussions is disabled; if a handler is registered with `isDiscussionsEnabled: false`, Obsidian hides it from the palette and executing it opens nothing. Enable Discussions and create the selected category in your repository before offering the command.

## Issue form contracts

GitHub [prefills issue form fields by their ids](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query). A label alone does not enable prefilling.

1. The bug form is `.github/ISSUE_TEMPLATE/bug_report.yml`. Give its fields the ids `plugin-version`, `obsidian-version`, `operating-system` and `environment`, as `BugReportIssueFormFieldId` declares. The environment includes the plugin, Obsidian and installer versions, platform, operating system (with the API level on Android), runtime (the Electron and Chromium versions on desktop, the Capacitor platform and its web view on mobile: the Android System WebView's version, or the iOS version, since WKWebView ships with iOS), device and other enabled plugins.

   The device line holds only coarse values, because the report is pasted into a public issue: on mobile the manufacturer and model, `phone` or `tablet`, and `emulator` or `simulator` for a virtual device; everywhere the screen size in CSS pixels with the pixel ratio and, where Chromium answers it, the approximate memory from `navigator.deviceMemory`. The name the user gave the device, serial numbers and identifiers are never read. Nothing is collected before the user runs `Report a bug`, and nothing is sent anywhere: the report only becomes an issue-form link the user reviews and can edit before submitting. Say so in your plugin's README bug-report section, so users know what a report contains.
2. The feature form is `.github/ISSUE_TEMPLATE/feature_request.yml`. Give its version input the id `plugin-version`, as `FeatureRequestIssueFormFieldId.PluginVersion` declares. No environment dump is collected. A missing plugin manifest produces `unknown` for the version.

For example, the feature form can include:

```yaml
- type: input
  id: plugin-version
  attributes:
    label: Plugin version
```

`OpenFeatureRequestCommandHandler` also accepts `template` for a different form file name and `title` to override the form's own title. The URL helpers [getFeatureRequestIssueFormUrl](/obsidian-lib/api/feature-request/getFeatureRequestIssueFormUrl/) and [getGitHubDiscussionUrl](/obsidian-lib/api/git-hub-discussion/getGitHubDiscussionUrl/) are available when you need a link outside the command palette. The handlers share [OpenGitHubCommandHandler](/obsidian-lib/api/command-handlers/open-git-hub-command-handler/OpenGitHubCommandHandler/), which owns the repository and browser-opening behavior.

The [feature command tests](https://github.com/mnaoumov/obsidian-lib/blob/main/src/command-handlers/open-feature-request-command-handler.test.ts), [discussion command tests](https://github.com/mnaoumov/obsidian-lib/blob/main/src/command-handlers/open-discussion-command-handler.test.ts) and [Obsidian integration test](https://github.com/mnaoumov/obsidian-lib/blob/main/src/command-handlers/git-hub-commands.obsidian.integration.test.ts) pin registration, navigation and disabled Discussions behavior.

## Bug-report diagnostics

A bug report can also carry logs and the plugin's own settings, but only ones the user has seen and agreed to send. Override `getBugReportDiagnostics()` in a `PluginBase` plugin, or pass `getDiagnostics` to `OpenBugReportCommandHandler`. It is called each time the command runs and returns [BugReportDiagnosticSection](/obsidian-lib/api/bug-report-diagnostics/BugReportDiagnosticSection/) objects. When it returns any, a review modal opens before the browser does. It shows a switch per section and a preview of the exact text the form will receive. A section marked `isPotentiallyPrivate` starts switched off, and Cancel opens nothing. Without `getDiagnostics` the command behaves as before: the form opens with the environment only.

```ts
import { BugReportLogBuffer, createSettingsDiagnosticSection } from '@mnaoumov/obsidian-lib/bug-report-diagnostics';
import { OpenBugReportCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/open-bug-report-command-handler';
import { Plugin } from 'obsidian';

export class AlphaPlugin extends Plugin {
  private readonly bugReportLog = new BugReportLogBuffer({ maxEntries: 100 });

  public override async onload(): Promise<void> {
    const settings: unknown = await this.loadData();
    this.bugReportLog.add('Loaded');
    this.addCommand(new OpenBugReportCommandHandler({
      app: this.app,
      getDiagnostics: () => [
        this.bugReportLog.toSection(),
        createSettingsDiagnosticSection({ secretKeys: ['apiToken'], settings })
      ],
      gitHubRepo: 'owner/repo',
      pluginId: this.manifest.id
    }).buildCommand());
  }
}
```

What each helper does, and what it does not:

1. [BugReportLogBuffer](/obsidian-lib/api/bug-report-diagnostics/BugReportLogBuffer/) keeps only what the plugin `add`s after creating it, each entry timestamped. Nothing reads the console, so there is no history from before the buffer existed. It keeps at most `maxEntries` entries (200 by default), dropping the oldest first, and cuts an entry longer than `maxEntryLength` (2,000 characters) with a `[truncated]` marker. Its section is potentially private.
2. [createSettingsDiagnosticSection](/obsidian-lib/api/bug-report-diagnostics/createSettingsDiagnosticSection/) renders the settings object you pass, normally your own `data.json`, as JSON. It never reads another plugin's data. The values of the `secretKeys` you name are replaced with `[redacted]` at any depth, compared without case. Redaction finds only those keys. A token pasted into some other field is not caught, which is why the section starts excluded and the user sees the preview.
3. Before the review, the handler scrubs every section with [scrubBugReportText](/obsidian-lib/api/bug-report-scrubber/scrubBugReportText/), a second wall behind `secretKeys` that also covers log entries. It masks the shapes of well-known tokens (GitHub, GitLab, Slack, AWS access key ids, Google API keys, Stripe, Anthropic, OpenAI and npm keys, JWTs, `Bearer` tokens, private key blocks, and credentials in a URL) as `[redacted <kind>]`, and replaces the vault folder with `<vault>` and, on desktop, the home folder with `<home>`, whichever separator or letter case the text uses. The preview shows the scrubbed text, which is what is sent. It matches shapes, so it does not find every secret either.
4. Each section is rendered as a `### <title>` heading and a fenced block longer than any backtick run in its content, then appended to the `environment` field. No new form field id is needed.

### Reports too long for a link

GitHub fails a long issue-form URL instead of truncating it. Measured against `github.com` on 2026-11-07, signed out, a URL of about 6,540 characters still opened the form, about 8,088 got a 502, and 8,288 or more got a 414. [buildBugReportIssueFormLink](/obsidian-lib/api/bug-report/buildBugReportIssueFormLink/) therefore measures the encoded URL against `DEFAULT_BUG_REPORT_MAX_URL_LENGTH` (6,000 characters, overridable with `maxUrlLength`). Non-ASCII text counts at its percent-encoded size, so one Cyrillic letter costs 6 characters and an emoji costs 12. When the report fits, the link carries all of it. When it does not, the environment field gets a short note asking the user to paste, the other fields keep their values, and the full text is returned as `clipboardText`. The handler copies it to the clipboard, shows a notice, and opens the short link. If the clipboard refuses the write, which can happen when the window has no focus or the platform blocks it, a modal shows the text read-only for copying by hand, with a button that opens the form. Nothing is truncated on either path. `getBugReportIssueFormUrl` keeps returning the full link regardless of length, as it always has.
