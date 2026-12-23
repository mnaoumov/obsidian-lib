/**
 * @file
 *
 * Drives the batched changelog notice in a real Obsidian: one notice for three plugins, where each of the three
 * buttons dismisses its own entry, does its own act, leaves the other entries in view, and the last one closes the
 * notice.
 *
 * It also runs the two components that queue an entry for one plugin over one real settings component: an update with
 * release notes gives one entry and no modal, whichever component loads first, and only `What's new` opens the notes.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { PluginManifest } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { PluginSettingsComponentBase as PluginSettingsComponentBaseType } from './components/plugin-settings-component.ts';

interface ChangelogNoticeRunResult {
  readonly dismissed: string[];
  readonly isShownAfterLastDismissal: boolean;
  readonly isShownAfterWhatsNew: boolean;
  readonly opened: string[];
  readonly text: string;
  readonly textAfterWhatsNew: string;
}

interface ReleaseNotesRunInput {
  readonly isReleaseNotesFirst: boolean;
  readonly storedData: StoredData | undefined;
}

interface ReleaseNotesRunResult {
  readonly collapsedVersions: string[];
  readonly latestVersions: string[];
  readonly modalCountAfterWhatsNew: number;
  readonly modalCountBeforeWhatsNew: number;
  readonly noticeText: null | string;
  readonly openDetailsCount: number;
  readonly savedReleaseNotesShown: readonly string[];
}

interface StoredData {
  readonly __obsidianLib: object;
  readonly releaseNotesShown: readonly string[];
}

const UPDATED_FROM_1_0_0: StoredData = { __obsidianLib: { changelogNotice: { lastSeenVersion: '1.0.0' } }, releaseNotesShown: ['1.0.0'] };

async function runReleaseNotes(input: ReleaseNotesRunInput): Promise<ReleaseNotesRunResult> {
  // Under the transport's ~30s per-closure cap, not at it: three waits of 4 s each and one 3 s sleep.
  return await evalInObsidian({
    async callback({ app, isReleaseNotesFirst, lib, storedData }): Promise<ReleaseNotesRunResult> {
      const {
        castTo,
        ChangelogNoticeComponent,
        ChangelogNoticeController,
        clickElement,
        noopAsync,
        PluginSettingsComponentBase,
        ReleaseNotesComponent,
        ShowChangelogOn,
        waitUntil
      } = lib;
      // Longer than the batch delay, so a notice that should not come has had its time.
      const BATCH_SETTLE_IN_MILLISECONDS = 3000;
      const WAIT_TIMEOUT_IN_MILLISECONDS = 4000;

      interface AsyncEventSourceStub {
        readonly offref: () => void;
      }

      interface EventReferenceStub {
        readonly asyncEventSource: AsyncEventSourceStub;
      }

      class ProbeSettings {
        public releaseNotesShown: readonly string[] = [];
      }

      function countModals(): number {
        return activeDocument.querySelectorAll('.modal-container').length;
      }

      function createReleaseNote(text: string): DocumentFragment {
        return createFragment((f) => {
          f.appendText(text);
        });
      }

      function findNotice(): HTMLElement | null {
        return [...activeDocument.querySelectorAll<HTMLElement>('.notice')].find((el) => el.textContent.includes(manifest.name)) ?? null;
      }

      function findButton(parentEl: HTMLElement, text: string): HTMLElement {
        const button = [...parentEl.querySelectorAll('button')].find((el) => el.textContent === text);
        if (!button) {
          throw new Error(`No ${text} button.`);
        }
        return button;
      }

      const manifest = castTo<PluginManifest>({ id: 'release-notes-test', name: 'Release notes test', version: '3.0.0' });
      let data: unknown = storedData;
      const pluginSettingsComponent = new PluginSettingsComponentBase<ProbeSettings>({
        dataHandler: {
          loadData: async (): Promise<unknown> => {
            await noopAsync();
            return data;
          },
          saveData: async (newData): Promise<void> => {
            await noopAsync();
            data = newData;
          }
        },
        pluginEventSource: castTo<ConstructorParameters<typeof PluginSettingsComponentBase<ProbeSettings>>[0]['pluginEventSource']>({
          on: (): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })
        }),
        pluginSettingsClass: ProbeSettings
      });
      // Only this package's own sources see the private member that makes the two types differ; its declarations erase it.
      const untypedSettingsComponent = castTo<PluginSettingsComponentBaseType<object>>(pluginSettingsComponent);
      const releaseNotesComponent = new ReleaseNotesComponent({
        app,
        getShownReleaseNoteVersions: (): readonly string[] => pluginSettingsComponent.settings.releaseNotesShown,
        gitHubRepo: 'owner/repo',
        manifest,
        pluginSettingsComponent: untypedSettingsComponent,
        releaseNotesProvider: (): Record<string, DocumentFragment> => ({
          '1.0.0': createReleaseNote('Note 1.0.0'),
          '2.0.0': createReleaseNote('Note 2.0.0'),
          '3.0.0': createReleaseNote('Note 3.0.0')
        }),
        setShownReleaseNoteVersions: async (versions): Promise<void> => {
          await pluginSettingsComponent.editAndSave((settings) => {
            settings.releaseNotesShown = [...versions];
          });
        }
      });
      const changelogNoticeComponent = new ChangelogNoticeComponent({
        app,
        changelogNoticeController: new ChangelogNoticeController({ defaultShowChangelogOn: ShowChangelogOn.MajorAndMinorUpdates, pluginSettingsComponent: untypedSettingsComponent }),
        gitHubRepo: 'owner/repo',
        manifest
      });
      const components = isReleaseNotesFirst ? [releaseNotesComponent, changelogNoticeComponent] : [changelogNoticeComponent, releaseNotesComponent];
      const modalCountAtStart = countModals();

      try {
        await pluginSettingsComponent.loadWithPromises();
        for (const component of components) {
          await component.loadWithPromises();
        }
        await sleep(BATCH_SETTLE_IN_MILLISECONDS);

        const modalCountBeforeWhatsNew = countModals() - modalCountAtStart;
        const noticeEl = findNotice();
        const savedReleaseNotesShown = castTo<ProbeSettings>(data).releaseNotesShown;
        if (!noticeEl) {
          return {
            collapsedVersions: [],
            latestVersions: [],
            modalCountAfterWhatsNew: 0,
            modalCountBeforeWhatsNew,
            noticeText: null,
            openDetailsCount: 0,
            savedReleaseNotesShown
          };
        }

        const noticeText = noticeEl.textContent;
        const whatsNewButton = findButton(noticeEl, 'What\'s new');
        // Obsidian slides a new notice in from `translateX(350px)`; a click during the slide misses the button.
        let lastLeft = NaN;
        await waitUntil({
          message: 'The notice finishes sliding in',
          predicate: () => {
            const left = whatsNewButton.getBoundingClientRect().left;
            const isSettled = left === lastLeft;
            lastLeft = left;
            return isSettled;
          },
          timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
        });
        await clickElement({ element: whatsNewButton });
        await waitUntil({
          message: 'What\'s new opens the release notes',
          predicate: () => countModals() > modalCountAtStart,
          timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
        });
        const modalCountAfterWhatsNew = countModals() - modalCountAtStart;
        const modalEl = [...activeDocument.querySelectorAll<HTMLElement>('.modal-container')].at(-1);
        if (!modalEl) {
          throw new Error('No modal.');
        }
        const result = {
          collapsedVersions: Array.from(modalEl.querySelectorAll(':scope details:not([open]) > summary'), (el) => el.textContent),
          latestVersions: Array.from(modalEl.querySelectorAll('h3'), (el) => el.textContent),
          modalCountAfterWhatsNew,
          modalCountBeforeWhatsNew,
          noticeText,
          openDetailsCount: modalEl.querySelectorAll('details[open]').length,
          savedReleaseNotesShown
        };
        await clickElement({ element: findButton(modalEl, 'OK') });
        await waitUntil({
          message: 'The release notes and the notice close',
          predicate: () => countModals() === modalCountAtStart && findNotice() === null,
          timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
        });
        return result;
      } finally {
        for (const component of components) {
          component.unload();
        }
        pluginSettingsComponent.unload();
      }
    },
    input: { ...input }
  });
}

describe('changelog notice batch', () => {
  it.each([true, false])('should announce release notes in one entry and open them only from What\'s new (release notes first: %s)', async (isReleaseNotesFirst) => {
    const result = await runReleaseNotes({ isReleaseNotesFirst, storedData: UPDATED_FROM_1_0_0 });
    expect(result).toEqual({
      collapsedVersions: ['2.0.0'],
      latestVersions: ['3.0.0'],
      modalCountAfterWhatsNew: 1,
      modalCountBeforeWhatsNew: 0,
      noticeText: 'Release notes test updated to 3.0.0.What\'s newCloseDon\'t show again',
      openDetailsCount: 0,
      savedReleaseNotesShown: ['1.0.0', '2.0.0', '3.0.0']
    });
  });

  it('should record the release notes and show no notice on a first install', async () => {
    const result = await runReleaseNotes({ isReleaseNotesFirst: true, storedData: undefined });
    expect(result.noticeText).toBeNull();
    expect(result.modalCountBeforeWhatsNew).toBe(0);
    expect(result.savedReleaseNotesShown).toEqual(['1.0.0', '2.0.0', '3.0.0']);
  });

  it('should list every queued plugin in one notice that stays until the last entry is dismissed', async () => {
    // Under the transport's ~30s per-closure cap, not at it: five waits of 4 s each.
    const result = await evalInObsidian({
      async callback({ lib: { clickElement, flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil } }): Promise<ChangelogNoticeRunResult> {
        // Declared inside the closure, because the closure is serialized into Obsidian.
        const WAIT_TIMEOUT_IN_MILLISECONDS = 4000;
        const opened: string[] = [];
        const dismissed: string[] = [];
        for (const id of ['a', 'b', 'c']) {
          queueChangelogNotice({
            neverShowAgain: () => {
              dismissed.push(id);
              return noopAsync();
            },
            openChangelog: () => {
              opened.push(id);
              return noopAsync();
            },
            pluginId: `changelog-notice-test-${id}`,
            pluginName: `Changelog test ${id}`,
            version: '2.0.0'
          });
        }

        const notice = flushChangelogNotices();
        if (!notice) {
          throw new Error('No notice was shown.');
        }

        try {
          const buttons = [...notice.messageEl.querySelectorAll('button')];
          // Each entry carries What's new, Close and Don't show again, in that order, and the entries are sorted a, b, c.
          const whatsNewButton = buttons.find((button) => button.textContent === 'What\'s new');
          const neverShowAgainButton = buttons.filter((button) => button.textContent === 'Don\'t show again')[1];
          const closeButton = buttons.filter((button) => button.textContent === 'Close')[2];
          const text = notice.messageEl.textContent;

          // Obsidian slides a new notice in from `translateX(350px)`; a click during the slide misses the button.
          let lastLeft = NaN;
          await waitUntil({
            message: 'The notice finishes sliding in',
            predicate: () => {
              const left = (whatsNewButton as HTMLElement).getBoundingClientRect().left;
              const isSettled = left === lastLeft;
              lastLeft = left;
              return isSettled;
            },
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          await clickElement({ element: whatsNewButton as HTMLElement });
          await waitUntil({ message: 'The What\'s new button runs', predicate: () => opened.length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          const isShownAfterWhatsNew = notice.messageEl.isConnected;
          const textAfterWhatsNew = notice.messageEl.textContent;

          await clickElement({ element: neverShowAgainButton as HTMLElement });
          await waitUntil({ message: 'The second entry is dismissed', predicate: () => dismissed.length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          await clickElement({ element: closeButton as HTMLElement });
          await waitUntil({
            message: 'The notice closes with its last entry',
            predicate: () => !notice.messageEl.isConnected,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          return { dismissed, isShownAfterLastDismissal: notice.messageEl.isConnected, isShownAfterWhatsNew, opened, text, textAfterWhatsNew };
        } finally {
          notice.hide();
        }
      }
    });

    expect(result.text).toContain('Changelog test a updated to 2.0.0.');
    expect(result.text).toContain('Changelog test b updated to 2.0.0.');
    expect(result.text).toContain('Changelog test c updated to 2.0.0.');
    expect(result.opened).toEqual(['a']);
    expect(result.isShownAfterWhatsNew).toBe(true);
    expect(result.textAfterWhatsNew).not.toContain('Changelog test a');
    expect(result.textAfterWhatsNew).toContain('Changelog test b');
    expect(result.dismissed).toEqual(['b']);
    expect(result.isShownAfterLastDismissal).toBe(false);
  });
});
