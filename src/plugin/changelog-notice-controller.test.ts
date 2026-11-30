/**
 * @file
 *
 * Tests for {@link ChangelogNoticeController}.
 */

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

import {
  CHANGELOG_NOTICE_RECORD_KEY,
  ShowChangelogOn
} from '../changelog-notice.ts';
import { ChangelogNoticeController } from './changelog-notice-controller.ts';

interface Fixture {
  readonly controller: ChangelogNoticeController;
  readonly setLibraryRecordValue: ReturnType<typeof vi.fn>;
  readonly stored: () => unknown;
  readonly whenLoadedFromFile: ReturnType<typeof vi.fn>;
}

function createFixture(initialRecord?: unknown): Fixture {
  let record = initialRecord;
  const setLibraryRecordValue = vi.fn((_key: string, value: unknown) => {
    record = value;
    return noopAsync();
  });
  const whenLoadedFromFile = vi.fn(noopAsync);
  const controller = new ChangelogNoticeController({
    defaultShowChangelogOn: ShowChangelogOn.MajorAndMinorUpdates,
    pluginSettingsComponent: castTo<PluginSettingsComponentBase<object>>({
      getLibraryRecordValue: (): unknown => record,
      setLibraryRecordValue,
      whenLoadedFromFile
    })
  });
  return { controller, setLibraryRecordValue, stored: () => record, whenLoadedFromFile };
}

describe('ChangelogNoticeController', () => {
  it('should read no version and the plugin default while nothing is stored', () => {
    const { controller } = createFixture();
    expect(controller.lastSeenVersion).toBeNull();
    expect(controller.showChangelogOn).toBe(ShowChangelogOn.MajorAndMinorUpdates);
  });

  it('should record a new version and skip the save when it is unchanged', async () => {
    const { controller, setLibraryRecordValue, stored } = createFixture({ showChangelogOn: 'major' });
    await controller.setLastSeenVersion('1.2.0');
    expect(stored()).toEqual({ lastSeenVersion: '1.2.0', showChangelogOn: 'major' });
    expect(setLibraryRecordValue).toHaveBeenCalledWith(CHANGELOG_NOTICE_RECORD_KEY, expect.anything());

    await controller.setLastSeenVersion('1.2.0');
    expect(setLibraryRecordValue).toHaveBeenCalledTimes(1);
    expect(controller.lastSeenVersion).toBe('1.2.0');
  });

  it('should store the user choice, the default included', async () => {
    const { controller, stored } = createFixture({ lastSeenVersion: '1.0.0' });
    await controller.setShowChangelogOn(ShowChangelogOn.Never);
    expect(controller.showChangelogOn).toBe(ShowChangelogOn.Never);
    await controller.setShowChangelogOn(ShowChangelogOn.MajorAndMinorUpdates);
    expect(stored()).toEqual({ lastSeenVersion: '1.0.0', showChangelogOn: 'minor' });
  });

  it('should wait for the settings load', async () => {
    const { controller, whenLoadedFromFile } = createFixture();
    await controller.whenLoaded();
    expect(whenLoadedFromFile).toHaveBeenCalledOnce();
  });
});
