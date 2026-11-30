/**
 * @file
 *
 * Tests for the changelog notice decision and links.
 */

import {
  describe,
  expect,
  it
} from 'vitest';

import {
  getChangelogVersionAnchor,
  getGitHubChangelogUrl,
  isShowChangelogOn,
  parseChangelogNoticeRecord,
  shouldShowChangelog,
  ShowChangelogOn
} from './changelog-notice.ts';

describe('shouldShowChangelog', () => {
  it.each([
    [ShowChangelogOn.Never, '1.0.0', '2.0.0', false],
    [ShowChangelogOn.Never, '1.0.0', '1.0.1', false],
    [ShowChangelogOn.MajorUpdates, '1.0.0', '2.0.0', true],
    [ShowChangelogOn.MajorUpdates, '1.0.0', '1.1.0', false],
    [ShowChangelogOn.MajorUpdates, '1.0.0', '1.0.1', false],
    [ShowChangelogOn.MajorAndMinorUpdates, '1.0.0', '2.0.0', true],
    [ShowChangelogOn.MajorAndMinorUpdates, '1.0.0', '1.1.0', true],
    [ShowChangelogOn.MajorAndMinorUpdates, '1.0.0', '1.0.1', false],
    [ShowChangelogOn.MajorAndMinorUpdates, '1.9.0', '1.10.0', true],
    [ShowChangelogOn.EveryUpdate, '1.0.0', '1.0.1', true],
    [ShowChangelogOn.EveryUpdate, '1.0.0', '1.0.1-beta.1', true]
  ])('should decide %s from %s to %s as %s', (showChangelogOn, previousVersion, currentVersion, expected) => {
    expect(shouldShowChangelog({ currentVersion, previousVersion, showChangelogOn })).toBe(expected);
  });

  it('should never show on a downgrade, a reinstall or a version that is not semver', () => {
    expect(shouldShowChangelog({ currentVersion: '1.0.0', previousVersion: '2.0.0', showChangelogOn: ShowChangelogOn.EveryUpdate })).toBe(false);
    expect(shouldShowChangelog({ currentVersion: '1.0.0', previousVersion: '1.0.0', showChangelogOn: ShowChangelogOn.EveryUpdate })).toBe(false);
    expect(shouldShowChangelog({ currentVersion: 'next', previousVersion: '1.0.0', showChangelogOn: ShowChangelogOn.EveryUpdate })).toBe(false);
    expect(shouldShowChangelog({ currentVersion: '2.0.0', previousVersion: 'old', showChangelogOn: ShowChangelogOn.EveryUpdate })).toBe(false);
  });
});

describe('getChangelogVersionAnchor', () => {
  it('should build the anchor GitHub gives a version heading', () => {
    expect(getChangelogVersionAnchor('1.3.1')).toBe('131');
    expect(getChangelogVersionAnchor('2.0.0-Beta.1')).toBe('200-beta1');
    expect(getChangelogVersionAnchor('1.0.0 rc')).toBe('100-rc');
  });
});

describe('getGitHubChangelogUrl', () => {
  it('should deep-link to the version heading of CHANGELOG.md', () => {
    expect(getGitHubChangelogUrl({ gitHubRepo: 'owner/repo', version: '1.3.1' })).toBe('https://github.com/owner/repo/blob/HEAD/CHANGELOG.md#131');
  });
});

describe('isShowChangelogOn', () => {
  it('should accept only the setting values', () => {
    expect(isShowChangelogOn('minor')).toBe(true);
    expect(isShowChangelogOn('sometimes')).toBe(false);
    expect(isShowChangelogOn(1)).toBe(false);
  });
});

describe('parseChangelogNoticeRecord', () => {
  it('should keep well-formed fields and drop the rest', () => {
    expect(parseChangelogNoticeRecord(undefined)).toEqual({});
    expect(parseChangelogNoticeRecord(null)).toEqual({});
    expect(parseChangelogNoticeRecord('x')).toEqual({});
    expect(parseChangelogNoticeRecord({ lastSeenVersion: '', showChangelogOn: 'sometimes' })).toEqual({});
    expect(parseChangelogNoticeRecord({ extra: 1, lastSeenVersion: '1.0.0', showChangelogOn: 'major' })).toEqual({
      lastSeenVersion: '1.0.0',
      showChangelogOn: ShowChangelogOn.MajorUpdates
    });
  });
});
