/**
 * @file
 *
 * When a plugin update earns a changelog notice, and where its changelog link points.
 *
 * The decision is the user's `Show changelog on` setting compared against the semantic versions before and after
 * the update. The link deep-links to the new version's heading in the plugin's `CHANGELOG.md` on GitHub, which is
 * what every fleet release writes: one `## <version>` heading per release.
 */

import {
  compareVersions,
  validateStrict
} from 'compare-versions';

/**
 * Which plugin updates show a changelog notice.
 */
export enum ShowChangelogOn {
  /**
   * Every update, patches included.
   */
  EveryUpdate = 'every',

  /**
   * Updates that change the major or the minor version.
   */
  MajorAndMinorUpdates = 'minor',

  /**
   * Updates that change the major version.
   */
  MajorUpdates = 'major',

  /**
   * No update.
   */
  Never = 'never'
}

/**
 * The stored form of the changelog notice state, kept under {@link CHANGELOG_NOTICE_RECORD_KEY} of the library's
 * reserved `data.json` record.
 *
 * A wire format between plugin versions and devices: fields are only ever added, and an absent field means the
 * default.
 */
export interface ChangelogNoticeRecord {
  /**
   * The plugin version the user last ran, recorded on every load whose version differs.
   */
  readonly lastSeenVersion?: string;

  /**
   * The user's choice, absent while the plugin's default applies.
   */
  readonly showChangelogOn?: ShowChangelogOn;
}

/**
 * Parameters for {@link getGitHubChangelogUrl}.
 */
export interface GetGitHubChangelogUrlParams {
  /**
   * The plugin's `owner/name` GitHub repository.
   */
  readonly gitHubRepo: string;

  /**
   * The version whose changelog section the link opens.
   */
  readonly version: string;
}

/**
 * Parameters for {@link shouldShowChangelog}.
 */
export interface ShouldShowChangelogParams {
  /**
   * The version the plugin runs now.
   */
  readonly currentVersion: string;

  /**
   * The version the user ran before.
   */
  readonly previousVersion: string;

  /**
   * The user's setting.
   */
  readonly showChangelogOn: ShowChangelogOn;
}

/**
 * The key of the changelog notice state inside the library's reserved `data.json` record.
 */
export const CHANGELOG_NOTICE_RECORD_KEY = 'changelogNotice';

const MAJOR_AND_MINOR_PART_COUNT = 2;

const SHOW_CHANGELOG_ON_VALUES: ReadonlySet<string> = new Set<string>([
  ShowChangelogOn.EveryUpdate,
  ShowChangelogOn.MajorAndMinorUpdates,
  ShowChangelogOn.MajorUpdates,
  ShowChangelogOn.Never
]);

/**
 * Returns the anchor GitHub gives a `## <version>` heading of a rendered Markdown file.
 *
 * GitHub lowercases the heading, drops every character that is not a letter, a digit, a space, a hyphen or an
 * underscore, and turns spaces into hyphens, so `1.3.1` becomes `131` and `2.0.0-beta.1` becomes `200-beta1`.
 *
 * @param version - The version.
 * @returns The anchor, without the `#`.
 */
export function getChangelogVersionAnchor(version: string): string {
  return version.toLowerCase().replaceAll(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-');
}

/**
 * Builds the link to a version's section of a plugin's `CHANGELOG.md` on GitHub.
 *
 * @param params - The parameters.
 * @returns The URL.
 */
export function getGitHubChangelogUrl(params: GetGitHubChangelogUrlParams): string {
  return `https://github.com/${params.gitHubRepo}/blob/HEAD/CHANGELOG.md#${getChangelogVersionAnchor(params.version)}`;
}

/**
 * Checks whether a value is one of the {@link ShowChangelogOn} values.
 *
 * @param value - The value.
 * @returns Whether the value is a {@link ShowChangelogOn}.
 */
export function isShowChangelogOn(value: unknown): value is ShowChangelogOn {
  return typeof value === 'string' && SHOW_CHANGELOG_ON_VALUES.has(value);
}

/**
 * Reads a stored changelog notice record, dropping whatever part of it is malformed.
 *
 * @param value - The stored value, as read from `data.json`.
 * @returns The record, with only its well-formed fields.
 */
export function parseChangelogNoticeRecord(value: unknown): ChangelogNoticeRecord {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  const record = value as Record<string, unknown>;
  const lastSeenVersion = record['lastSeenVersion'];
  const showChangelogOn = record['showChangelogOn'];

  return {
    ...(typeof lastSeenVersion === 'string' && lastSeenVersion !== '' && { lastSeenVersion }),
    ...(isShowChangelogOn(showChangelogOn) && { showChangelogOn })
  };
}

/**
 * Decides whether an update from one version to another earns a changelog notice.
 *
 * A downgrade, a reinstall of the same version, or a version that is not strict semver never does.
 *
 * @param params - The parameters.
 * @returns Whether to show the notice.
 */
export function shouldShowChangelog(params: ShouldShowChangelogParams): boolean {
  const { currentVersion, previousVersion, showChangelogOn } = params;
  if (!validateStrict(currentVersion) || !validateStrict(previousVersion) || compareVersions(currentVersion, previousVersion) <= 0) {
    return false;
  }

  if (showChangelogOn === ShowChangelogOn.EveryUpdate) {
    return true;
  }

  const [currentMajor, currentMinor] = currentVersion.split('.', MAJOR_AND_MINOR_PART_COUNT);
  const [previousMajor, previousMinor] = previousVersion.split('.', MAJOR_AND_MINOR_PART_COUNT);
  return currentMajor === previousMajor ? showChangelogOn === ShowChangelogOn.MajorAndMinorUpdates && currentMinor !== previousMinor : showChangelogOn !== ShowChangelogOn.Never;
}
