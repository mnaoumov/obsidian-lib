/**
 * @file
 *
 * Resolves, searches and manages community plugins through Obsidian's public plugin registry and
 * store-install path.
 *
 * Obsidian's `community-plugins.json` is the authoritative source that maps a plugin `id` to its
 * `owner/name` GitHub repository — the plugin manifest itself carries no repository. Two copies exist: the
 * community directory's, read first, and the legacy one in `obsidian-releases`, read when the directory does
 * not list a plugin or cannot be read. This module uses
 * it to search the registry, to locate a plugin's GitHub releases (e.g. to download its shipped
 * demo-vault archive), and to install/update/uninstall/enable/disable an arbitrary community plugin — selected
 * by either its `id` or its display `name` — via Obsidian's own store path (`app.plugins.installPlugin`
 * + `enablePluginAndSave`), so any dev/deploy or tooling flow can reuse it.
 */

import type {
  App,
  PluginManifest
} from 'obsidian';

import { compare as compareVersions } from 'compare-versions';
import { requestUrl } from 'obsidian';

import { retryOnFileSystemTimeout } from './file-system-timeout.ts';
import { getObsidianLibState } from './obsidian-lib-state.ts';

/**
 * Selects a community plugin either by its id ({@link CommunityPluginByIdRef}) or by its display name
 * ({@link CommunityPluginByNameRef}).
 */
export type CommunityPluginRef = CommunityPluginByIdRef | CommunityPluginByNameRef;

/**
 * A single result of {@link searchCommunityPlugins}.
 */
export interface CommunityPluginSearchResult {
  /**
   * The plugin id.
   */
  readonly id: string;

  /**
   * The plugin display name.
   */
  readonly name: string;
}

/**
 * Parameters for {@link configureCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type ConfigureCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef & CommunityPluginSettings;

/**
 * Parameters for {@link disableCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type DisableCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef;

/**
 * Parameters for {@link enableCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type EnableCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef;

/**
 * Parameters for {@link installCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`, with an optional `fallbackRepo`.
 */
export type InstallCommunityPluginParams = CommunityPluginFallbackRepo & CommunityPluginOperationContext & CommunityPluginRef;

/**
 * Parameters for {@link installConfigureEnableCommunityPlugin}. Selects the plugin by either `pluginId`
 * or `pluginName`; `settings` is optional (omit for a plugin that needs no configuration).
 */
export type InstallConfigureEnableCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef & Partial<CommunityPluginSettings>;

/**
 * Parameters for {@link toggleEnableCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type ToggleEnableCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef & CommunityPluginToggleEnableState;

/**
 * Parameters for {@link toggleInstallCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type ToggleInstallCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef & CommunityPluginToggleInstallState;

/**
 * Parameters for {@link uninstallCommunityPlugin}. Selects the plugin by either `pluginId` or
 * `pluginName`.
 */
export type UninstallCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef;

/**
 * Parameters for {@link updateCommunityPlugin}. Selects the plugin by either `pluginId` or `pluginName`.
 */
export type UpdateCommunityPluginParams = CommunityPluginOperationContext & CommunityPluginRef;

/**
 * Selects a community plugin by its id.
 */
interface CommunityPluginByIdRef {
  /**
   * The plugin id.
   */
  readonly pluginId: string;
}

/**
 * Selects a community plugin by its display name (as listed in Obsidian's community registry).
 */
interface CommunityPluginByNameRef {
  /**
   * The plugin display name.
   */
  readonly pluginName: string;
}

/**
 * A single entry in Obsidian's `community-plugins.json` registry.
 */
interface CommunityPluginEntry {
  /**
   * The plugin author.
   */
  readonly author: string;

  /**
   * The plugin description.
   */
  readonly description: string;

  /**
   * The plugin id.
   */
  readonly id: string;

  /**
   * The plugin display name.
   */
  readonly name: string;

  /**
   * The plugin's `owner/name` GitHub repository.
   */
  readonly repo: string;
}

/**
 * The repository to install from when no registry lists the plugin.
 */
interface CommunityPluginFallbackRepo {
  /**
   * The `owner/name` GitHub repository to install the plugin from when no community registry lists it, for
   * a plugin whose home is known and which may drop out of a registry for a while. Omit to throw instead.
   */
  readonly fallbackRepo?: string;
}

/**
 * The Obsidian app instance a community-plugin operation runs against.
 */
interface CommunityPluginOperationContext {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;
}

/**
 * One registry {@link getCommunityPluginEntries} reads, in the order they are asked.
 */
interface CommunityPluginRegistrySource {
  /**
   * The key the source's fetch is cached under on the shared plugin state.
   */
  readonly stateKey: string;

  /**
   * The URL of the source's `community-plugins.json`.
   */
  readonly url: string;
}

/**
 * The settings to merge into a community plugin's `data.json`.
 */
interface CommunityPluginSettings {
  /**
   * The settings object shallow-merged over the plugin's existing `data.json` (the file is created if
   * absent).
   */
  readonly settings: object;
}

/**
 * The desired enabled state for {@link toggleEnableCommunityPlugin}.
 */
interface CommunityPluginToggleEnableState {
  /**
   * The desired enabled state: `true` enables the plugin, `false` disables it.
   */
  readonly isEnabled: boolean;
}

/**
 * The desired installed state for {@link toggleInstallCommunityPlugin}.
 */
interface CommunityPluginToggleInstallState {
  /**
   * The desired installed state: `true` installs the plugin, `false` uninstalls it.
   */
  readonly isInstalled: boolean;
}

/**
 * The one method {@link configureCommunityPlugin} needs from a plugin's settings component to configure
 * it live. Declared structurally rather than importing `PluginSettingsComponent`, so a plugin built on
 * any version of it -- or on its own equivalent -- is configurable without a shared nominal type.
 */
interface EditableSettingsComponent {
  readonly editAndSave: (settingsEditor: (settings: object) => void) => Promise<void>;
}

/**
 * The subset of a GitHub release we read.
 */
interface GitHubRelease {
  /**
   * The release tag, a bare version such as `1.2.3`.
   */
  readonly tag_name: string;
}

// The community directory first: it is what Obsidian now lists plugins from, and a plugin can stay listed there
// while it is missing from the legacy file (`folder-notes` dropped out of it on 2026-11-30 while the directory
// still showed it). The directory serves the legacy file's shape, so one parser reads both. The legacy file is
// the fallback, for a directory that is down or an id it does not list.
const COMMUNITY_PLUGIN_REGISTRY_SOURCES: readonly CommunityPluginRegistrySource[] = [
  {
    stateKey: 'communityDirectoryPluginEntriesPromise',
    url: 'https://community.obsidian.md/assets/community-plugins.json'
  },
  {
    stateKey: 'communityPluginEntriesPromise',
    url: 'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-plugins.json'
  }
];
const DATA_JSON_INDENT = 2;

/**
 * The result of {@link configureCommunityPlugin}.
 */
export enum ConfigureCommunityPluginResult {
  /**
   * The settings were applied through the running plugin's own settings component, which both updated
   * them in memory and persisted them. The plugin is already using them, so it must NOT be reloaded.
   */
  AppliedLive = 'appliedLive',

  /**
   * The settings were already present in the plugin's `data.json`, so nothing was written.
   */
  Skipped = 'skipped',

  /**
   * The settings were merged into the plugin's `data.json`, which was written.
   */
  Success = 'success'
}

/**
 * The result of {@link updateCommunityPlugin}.
 */
export enum UpdateCommunityPluginResult {
  /**
   * The installed copy is already at (or past) the latest release, so nothing was downloaded.
   */
  AlreadyUpToDate = 'alreadyUpToDate',

  /**
   * The latest release was installed over the old copy, which Obsidian reloaded if it was running.
   */
  Updated = 'updated'
}

/**
 * Thrown when Obsidian refuses to enable a plugin: its `enablePlugin` / `enablePluginAndSave` resolved
 * `false`, because the plugin is unknown, deprecated, desktop-only on mobile, or threw while loading.
 */
export class PluginEnableRefusedError extends Error {
  /**
   * Creates a {@link PluginEnableRefusedError}.
   *
   * @param pluginId - The id of the plugin Obsidian refused to enable.
   */
  public constructor(public readonly pluginId: string) {
    super(`Obsidian refused to enable the plugin "${pluginId}".`);
    this.name = 'PluginEnableRefusedError';
  }
}

/**
 * Configures a community plugin, preferring the running plugin's own settings component over its
 * `data.json`.
 *
 * When the plugin is loaded AND exposes a `pluginSettingsComponent` with an `editAndSave` method, the
 * settings are shallow-merged through it: they take effect immediately and are persisted, so the plugin
 * needs no reload and {@link ConfigureCommunityPluginResult.AppliedLive} is returned. This is what lets a
 * plugin's own script reconfigure it without the disable/enable cycle that would tear down the very code
 * doing the reconfiguring. Note that this path runs the plugin's setting validators, so an invalid value
 * is replaced by its default rather than written through verbatim.
 *
 * Otherwise the settings are written into the plugin's `data.json`, shallow-merged over any existing
 * settings (creating the file if absent). Writing settings BEFORE the plugin is enabled makes it load
 * already configured, with no reload. A no-op write is skipped: when the merge changes nothing, the file
 * is left untouched and {@link ConfigureCommunityPluginResult.Skipped} is returned, so a caller can avoid
 * reloading an already-correctly-configured plugin.
 *
 * An existing `data.json` that cannot be read or parsed is never overwritten: the failure is thrown and
 * nothing is written.
 *
 * @param params - The {@link ConfigureCommunityPluginParams}.
 * @returns A {@link Promise} that resolves to {@link ConfigureCommunityPluginResult.AppliedLive} if the
 * running plugin applied them itself (no reload needed), {@link ConfigureCommunityPluginResult.Success} if
 * the `data.json` content changed (and was written), or {@link ConfigureCommunityPluginResult.Skipped} if
 * the settings were already present (nothing written).
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 * @throws If the plugin's `data.json` exists but cannot be read or parsed.
 */
export async function configureCommunityPlugin(params: ConfigureCommunityPluginParams): Promise<ConfigureCommunityPluginResult> {
  const { app, settings } = params;
  const pluginId = await resolveCommunityPluginId(params);

  const settingsComponent = getSettingsComponent(app.plugins.plugins[pluginId]);
  if (checkHasEditAndSave(settingsComponent)) {
    await settingsComponent.editAndSave((pluginSettings) => {
      Object.assign(pluginSettings, settings);
    });
    return ConfigureCommunityPluginResult.AppliedLive;
  }

  const dataPath = `${app.vault.configDir}/plugins/${pluginId}/data.json`;

  let data: object = {};
  const rawText = await readFileOrNull(app, dataPath);
  if (rawText !== null) {
    const parsed: unknown = JSON.parse(rawText);
    if (parsed !== null && typeof parsed === 'object') {
      data = parsed;
    }
  }

  const serializedBefore = JSON.stringify(data);
  Object.assign(data, settings);
  if (JSON.stringify(data) === serializedBefore) {
    return ConfigureCommunityPluginResult.Skipped;
  }

  const serialized = String(JSON.stringify(data, null, DATA_JSON_INDENT));
  await app.vault.adapter.write(dataPath, `${serialized}\n`);
  return ConfigureCommunityPluginResult.Success;
}

/**
 * Disables a community plugin (persisting the change) if it is currently enabled. Idempotent — a no-op
 * when the plugin is already disabled.
 *
 * @param params - The {@link DisableCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin is disabled.
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 */
export async function disableCommunityPlugin(params: DisableCommunityPluginParams): Promise<void> {
  const { app } = params;
  const pluginId = await resolveCommunityPluginId(params);
  if (!app.plugins.enabledPlugins.has(pluginId)) {
    return;
  }
  await app.plugins.disablePluginAndSave(pluginId);
}

/**
 * Enables a community plugin (persisting the change) if it is not already enabled. Idempotent — a no-op
 * when the plugin is already enabled.
 *
 * @param params - The {@link EnableCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin is enabled.
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 * @throws If the plugin is not installed.
 * @throws {@link PluginEnableRefusedError} If Obsidian refused to enable the plugin; nothing is saved then.
 */
export async function enableCommunityPlugin(params: EnableCommunityPluginParams): Promise<void> {
  const { app } = params;
  const pluginId = await resolveCommunityPluginId(params);
  if (app.plugins.enabledPlugins.has(pluginId)) {
    return;
  }
  if (!Object.hasOwn(app.plugins.manifests, pluginId)) {
    throw new Error(`Plugin '${pluginId}' is not installed, so it cannot be enabled.`);
  }
  if (!await app.plugins.enablePluginAndSave(pluginId)) {
    throw new PluginEnableRefusedError(pluginId);
  }
}

/**
 * Resolves the `owner/name` GitHub repository of a community plugin from Obsidian's public registries: the
 * community directory's `community-plugins.json` first, then the legacy one in `obsidian-releases`, which is
 * fetched only when the directory does not list the plugin or cannot be read.
 *
 * Each registry is fetched once and cached on the shared plugin state for subsequent calls; a failed
 * fetch is not cached, so a later call retries.
 *
 * @param pluginId - The plugin id to look up.
 * @returns A {@link Promise} resolving to the plugin's `owner/name` repository, or `null` if no registry
 * lists the plugin.
 * @throws If no registry can be read.
 */
export async function getCommunityPluginRepo(pluginId: string): Promise<null | string> {
  const entry = await findCommunityPluginEntry((candidate) => candidate.id === pluginId);
  return entry?.repo ?? null;
}

/**
 * Resolves the latest release version (the release `tag_name`, a bare version such as `1.2.3`) of a
 * GitHub repository.
 *
 * @param repo - The `owner/name` GitHub repository.
 * @returns A {@link Promise} resolving to the latest release version.
 */
export async function getLatestReleaseVersion(repo: string): Promise<string> {
  const response = await requestUrl(`https://api.github.com/repos/${repo}/releases/latest`);
  const release = response.json as GitHubRelease;
  return release.tag_name;
}

/**
 * Installs a community plugin from the official store if it is not already installed. Idempotent — a
 * no-op when the plugin is already installed. Resolves the plugin's repository from Obsidian's
 * community registries ({@link getCommunityPluginRepo}), falling back to `fallbackRepo` when none lists it,
 * reads the latest release version and its manifest, and installs it through Obsidian's own `installPlugin`
 * path.
 *
 * @param params - The {@link InstallCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin is installed.
 * @throws If the plugin is not listed in Obsidian's community plugins registries and no `fallbackRepo` is
 * given, or if Obsidian's install left the plugin uninstalled.
 */
export async function installCommunityPlugin(params: InstallCommunityPluginParams): Promise<void> {
  const { app } = params;
  const pluginId = await resolveCommunityPluginId(params);
  if (Object.hasOwn(app.plugins.manifests, pluginId)) {
    return;
  }

  const repo = await getCommunityPluginRepo(pluginId) ?? params.fallbackRepo;
  if (!repo) {
    throw new Error(`Plugin '${pluginId}' was not found in the Obsidian community plugins registry.`);
  }

  const version = await getLatestReleaseVersion(repo);
  const manifest = await getPluginManifest(repo, version);
  // Obsidian's `installPlugin` reports a failed download or a mismatched manifest as a notice and returns, so
  // a missing manifest afterwards is the only sign; without this check the failure surfaced later as a
  // misleading `PluginEnableRefusedError`.
  await app.plugins.installPlugin(repo, version, manifest);
  if (!Object.hasOwn(app.plugins.manifests, pluginId)) {
    throw new Error(
      `Installing plugin '${pluginId}' ${version} from ${repo} left it uninstalled. Obsidian reports the cause as a notice and in the console.`
    );
  }
}

/**
 * Installs a community plugin, writes its settings, THEN enables it — in that order — so the plugin
 * loads already configured (a plugin enabled before it is configured runs its `onload` with default
 * settings and does nothing useful). If the plugin is already enabled and the settings changed, it is
 * disabled and re-enabled so the new settings take effect. `settings` is optional: omit it for a plugin
 * that needs no configuration. Composes {@link installCommunityPlugin}, {@link configureCommunityPlugin},
 * {@link enableCommunityPlugin} and {@link disableCommunityPlugin}.
 *
 * @param params - The {@link InstallConfigureEnableCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin is installed, configured and enabled.
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 */
export async function installConfigureEnableCommunityPlugin(params: InstallConfigureEnableCommunityPluginParams): Promise<void> {
  const { app, settings } = params;
  await installCommunityPlugin(params);
  const didSettingsChange = !!settings && await configureCommunityPlugin({ ...params, settings }) === ConfigureCommunityPluginResult.Success;
  const pluginId = await resolveCommunityPluginId(params);
  if (!app.plugins.enabledPlugins.has(pluginId)) {
    await enableCommunityPlugin(params);
  } else if (didSettingsChange) {
    await disableCommunityPlugin(params);
    await enableCommunityPlugin(params);
  }
}

/**
 * Searches Obsidian's public community plugins registry, returning the id and display name of every
 * plugin whose id, name, author or description contains the query (case-insensitive). An empty query
 * matches every plugin.
 *
 * @param query - The search query.
 * @returns A {@link Promise} resolving to the matching plugins' {@link CommunityPluginSearchResult}s.
 */
export async function searchCommunityPlugins(query: string): Promise<CommunityPluginSearchResult[]> {
  const entries = await getCommunityPluginEntries();
  const normalizedQuery = query.toLowerCase();
  return entries
    .filter((entry) =>
      entry.id.toLowerCase().includes(normalizedQuery)
      || entry.name.toLowerCase().includes(normalizedQuery)
      || entry.author.toLowerCase().includes(normalizedQuery)
      || entry.description.toLowerCase().includes(normalizedQuery)
    )
    .map((entry) => ({
      id: entry.id,
      name: entry.name
    }));
}

/**
 * Enables or disables a community plugin to match the desired state. Delegates to
 * {@link enableCommunityPlugin} / {@link disableCommunityPlugin}, so it is idempotent.
 *
 * @param params - The {@link ToggleEnableCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin matches the desired enabled state.
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 */
export async function toggleEnableCommunityPlugin(params: ToggleEnableCommunityPluginParams): Promise<void> {
  if (params.isEnabled) {
    await enableCommunityPlugin(params);
  } else {
    await disableCommunityPlugin(params);
  }
}

/**
 * Installs or uninstalls a community plugin to match the desired state. Delegates to
 * {@link installCommunityPlugin} / {@link uninstallCommunityPlugin}, so it is idempotent.
 *
 * @param params - The {@link ToggleInstallCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin matches the desired installed state.
 * @throws If installing and the plugin is not listed in Obsidian's community plugins registry.
 */
export async function toggleInstallCommunityPlugin(params: ToggleInstallCommunityPluginParams): Promise<void> {
  if (params.isInstalled) {
    await installCommunityPlugin(params);
  } else {
    await uninstallCommunityPlugin(params);
  }
}

/**
 * Uninstalls a community plugin if it is currently installed. Idempotent — a no-op when the plugin is
 * not installed.
 *
 * @param params - The {@link UninstallCommunityPluginParams}.
 * @returns A {@link Promise} that resolves once the plugin is uninstalled.
 * @throws If selected by `pluginName` and the name is not listed in Obsidian's community plugins registry.
 */
export async function uninstallCommunityPlugin(params: UninstallCommunityPluginParams): Promise<void> {
  const { app } = params;
  const pluginId = await resolveCommunityPluginId(params);
  if (!Object.hasOwn(app.plugins.manifests, pluginId)) {
    return;
  }
  // Obsidian's `uninstallPlugin` catches a failed folder removal (such as a file Windows holds busy), shows a
  // notice and keeps the manifest registered, so a later enable finds a half-removed plugin.
  await app.plugins.uninstallPlugin(pluginId);
  if (Object.hasOwn(app.plugins.manifests, pluginId)) {
    throw new Error(
      `Uninstalling plugin '${pluginId}' left it installed: Obsidian could not remove its folder. Obsidian reports the cause as a notice and in the console.`
    );
  }
}

/**
 * Updates an installed community plugin to its latest release, the way the community plugin browser's own
 * `Update` button does.
 *
 * Obsidian's `installPlugin` writes the release's files over the installed copy and, when the plugin is
 * running, disables and re-enables it so the new code loads — read from the shipped bundle (`1.14.4`), not
 * assumed. It reports its own failures (a failed download, a manifest whose id does not match) as a notice
 * and RETURNS rather than throwing, so the installed manifest is re-read afterwards and a version that did
 * not move to the release is thrown as a failure.
 *
 * @param params - The {@link UpdateCommunityPluginParams}.
 * @returns A {@link Promise} resolving to {@link UpdateCommunityPluginResult.Updated} once the latest release
 * is installed, or {@link UpdateCommunityPluginResult.AlreadyUpToDate} when the installed copy is not older
 * than it.
 * @throws If the plugin is not installed, is not listed in Obsidian's community plugins registry, or the
 * install did not leave the latest release in place.
 */
export async function updateCommunityPlugin(params: UpdateCommunityPluginParams): Promise<UpdateCommunityPluginResult> {
  const { app } = params;
  const pluginId = await resolveCommunityPluginId(params);
  const installedManifest = app.plugins.manifests[pluginId];
  if (!installedManifest) {
    throw new Error(`Plugin '${pluginId}' is not installed, so it cannot be updated.`);
  }

  const repo = await getCommunityPluginRepo(pluginId);
  if (!repo) {
    throw new Error(`Plugin '${pluginId}' was not found in the Obsidian community plugins registry.`);
  }

  const version = await getLatestReleaseVersion(repo);
  if (isAtLeastVersion(installedManifest.version, version)) {
    return UpdateCommunityPluginResult.AlreadyUpToDate;
  }

  const manifest = await getPluginManifest(repo, version);
  await app.plugins.installPlugin(repo, version, manifest);

  const updatedVersion = app.plugins.manifests[pluginId]?.version;
  if (updatedVersion !== manifest.version) {
    throw new Error(
      `Updating plugin '${pluginId}' to ${manifest.version} left version ${updatedVersion ?? '(none)'} installed. Obsidian reports the cause as a notice.`
    );
  }

  return UpdateCommunityPluginResult.Updated;
}

// Whether a plugin's `pluginSettingsComponent` can configure itself in place. Structural rather than an
// `instanceof`: the plugin was loaded from its own bundle, so even a plugin built on this very library
// carries its own copy of the class and would fail an identity check.
function checkHasEditAndSave(settingsComponent: unknown): settingsComponent is EditableSettingsComponent {
  return typeof settingsComponent === 'object'
    && settingsComponent !== null
    && 'editAndSave' in settingsComponent
    && typeof settingsComponent.editAndSave === 'function';
}

async function fetchCommunityPluginEntries(url: string): Promise<CommunityPluginEntry[]> {
  const response = await requestUrl(url);
  return response.json as CommunityPluginEntry[];
}

// The first entry `isMatch` accepts, asking each registry in turn and fetching a later one only when the
// earlier ones do not list the plugin. A source that fails is skipped; only when every source fails is the first
// failure thrown, so a miss is never reported for a registry that could not be read at all.
async function findCommunityPluginEntry(isMatch: (entry: CommunityPluginEntry) => boolean): Promise<CommunityPluginEntry | null> {
  const errors: unknown[] = [];
  for (const source of COMMUNITY_PLUGIN_REGISTRY_SOURCES) {
    let entries: CommunityPluginEntry[];
    try {
      entries = await getRegistrySourceEntries(source);
    } catch (error) {
      errors.push(error);
      continue;
    }
    const entry = entries.find((candidate) => isMatch(candidate));
    if (entry) {
      return entry;
    }
  }

  if (errors.length === COMMUNITY_PLUGIN_REGISTRY_SOURCES.length) {
    throw errors[0];
  }
  return null;
}

// Every listed plugin across the registries, the first source's entry winning for an id both list. A source that
// fails is skipped; only when every source fails is the first failure thrown.
async function getCommunityPluginEntries(): Promise<CommunityPluginEntry[]> {
  const entriesById = new Map<string, CommunityPluginEntry>();
  const errors: unknown[] = [];
  for (const source of COMMUNITY_PLUGIN_REGISTRY_SOURCES) {
    let entries: CommunityPluginEntry[];
    try {
      entries = await getRegistrySourceEntries(source);
    } catch (error) {
      errors.push(error);
      continue;
    }
    for (const entry of entries) {
      if (!entriesById.has(entry.id)) {
        entriesById.set(entry.id, entry);
      }
    }
  }

  if (errors.length === COMMUNITY_PLUGIN_REGISTRY_SOURCES.length) {
    throw errors[0];
  }
  return [...entriesById.values()];
}

async function getPluginManifest(repo: string, version: string): Promise<PluginManifest> {
  const response = await requestUrl(`https://github.com/${repo}/releases/download/${version}/manifest.json`);
  return response.json as PluginManifest;
}

async function getRegistrySourceEntries(source: CommunityPluginRegistrySource): Promise<CommunityPluginEntry[]> {
  const cache = getObsidianLibState<null | Promise<CommunityPluginEntry[]>>(source.stateKey, null);
  cache.value ??= fetchCommunityPluginEntries(source.url);

  try {
    return await cache.value;
  } catch (error) {
    cache.value = null;
    throw error;
  }
}

// Reads a loaded plugin's `pluginSettingsComponent`, or `null` when it has none. Takes `unknown` because
// A plugin is under no obligation to expose one, so there is no type to narrow from.
function getSettingsComponent(plugin: unknown): unknown {
  return typeof plugin !== 'object' || plugin === null || !('pluginSettingsComponent' in plugin) ? null : plugin.pluginSettingsComponent;
}

// A version that cannot be parsed reads as older, so an update is attempted rather than skipped: the install's
// own version check afterwards still catches a release that does not move it.
function isAtLeastVersion(installedVersion: string, latestVersion: string): boolean {
  try {
    return compareVersions(installedVersion, latestVersion, '>=');
  } catch {
    return false;
  }
}

// Reads a file's text, or `null` when the disk proves there is no such file. Never asks `exists`: it answers
// `false` for a locked or denied file too, and the caller would then write over what it could not see.
async function readFileOrNull(app: App, path: string): Promise<null | string> {
  const { adapter } = app.vault;
  return await retryOnFileSystemTimeout({
    operationFunction: async () => await adapter.stat(path) === null ? null : await adapter.read(path),
    operationName: `Read '${path}'`
  });
}

async function resolveCommunityPluginId(reference: CommunityPluginRef): Promise<string> {
  if ('pluginId' in reference) {
    return reference.pluginId;
  }

  const entry = await findCommunityPluginEntry((candidate) => candidate.name === reference.pluginName);
  if (!entry) {
    throw new Error(`Plugin named '${reference.pluginName}' was not found in the Obsidian community plugins registry.`);
  }
  return entry.id;
}
