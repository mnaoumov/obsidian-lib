import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  CORE_COMMAND_REPLACEMENT_RECORD_KEY,
  parseCoreCommandReplacementRecord
} from './components/core-command-replacement-component.ts';
import { LIBRARY_RECORD_KEY } from './components/plugin-settings-component.ts';
import { createAnsweredCoreCommandReplacementData } from './core-command-replacement-answers.ts';

describe('createAnsweredCoreCommandReplacementData', () => {
  it('should mark every given offer answered under the keys the component reads', () => {
    const data = createAnsweredCoreCommandReplacementData(['note-composer', 'quick-switcher']);

    expect(Object.keys(data)).toStrictEqual([LIBRARY_RECORD_KEY]);
    const libraryRecord = data[LIBRARY_RECORD_KEY] as Record<string, unknown>;
    expect(Object.keys(libraryRecord)).toStrictEqual([CORE_COMMAND_REPLACEMENT_RECORD_KEY]);
    expect(parseCoreCommandReplacementRecord(libraryRecord[CORE_COMMAND_REPLACEMENT_RECORD_KEY])).toStrictEqual({
      'note-composer': { isAnswered: true },
      'quick-switcher': { isAnswered: true }
    });
  });

  it('should answer nothing without a replacement id', () => {
    expect(createAnsweredCoreCommandReplacementData([])).toStrictEqual({ [LIBRARY_RECORD_KEY]: { [CORE_COMMAND_REPLACEMENT_RECORD_KEY]: {} } });
  });

  it('should load where Obsidian is absent', async () => {
    vi.resetModules();
    vi.doMock('obsidian', () => {
      throw new Error('Obsidian is absent');
    });

    try {
      await expect(import('./components/core-command-replacement-component.ts')).rejects.toThrow();
      const answers = await import('./core-command-replacement-answers.ts');
      expect(answers.createAnsweredCoreCommandReplacementData(['a'])).toStrictEqual(createAnsweredCoreCommandReplacementData(['a']));
    } finally {
      vi.doUnmock('obsidian');
      vi.resetModules();
    }
  });
});
