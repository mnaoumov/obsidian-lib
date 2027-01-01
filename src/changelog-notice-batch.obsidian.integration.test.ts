/**
 * @file
 *
 * Drives the batched changelog notice in a real Obsidian: one notice for four plugins, where `What's new` and a
 * plugin's own `Don't show again` dismiss their entry and leave the others in view, and the shared
 * `Don't show any again` answers for every plugin still listed and closes the notice. A plugin that updates later joins the notice while it is open, and brings back
 * neither a plugin taken off it nor a notice that was closed.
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
  readonly dismissedByOwnButton: string[];
  readonly isShownAfterNeverShowAnyAgain: boolean;
  readonly isShownAfterOwnNeverShowAgain: boolean;
  readonly isShownAfterWhatsNew: boolean;
  readonly opened: string[];
  readonly text: string;
  readonly textAfterOwnNeverShowAgain: string;
  readonly textAfterWhatsNew: string;
}

interface JoinRunResult {
  readonly textAfterClose: string;
  readonly textAfterJoin: string;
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

  it('should list every queued plugin in one notice that each plugin\'s own buttons keep open and Don\'t show any again closes', async () => {
    // Under the transport's ~30s per-closure cap, not at it: four waits of 4 s each.
    const result = await evalInObsidian({
      async callback({ lib: { clickElement, flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil } }): Promise<ChangelogNoticeRunResult> {
        // Declared inside the closure, because the closure is serialized into Obsidian.
        const WAIT_TIMEOUT_IN_MILLISECONDS = 4000;
        const opened: string[] = [];
        const dismissed: string[] = [];
        for (const id of ['a', 'b', 'c', 'd']) {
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
          // The entries are sorted by name, and each has its own What's new and Don't show again.
          const whatsNewButton = buttons.find((button) => button.textContent === 'What\'s new');
          const ownNeverShowAgainButton = buttons.filter((button) => button.textContent === 'Don\'t show again')[1];
          const neverShowAnyAgainButton = buttons.find((button) => button.textContent === 'Don\'t show any again');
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

          await clickElement({ element: ownNeverShowAgainButton as HTMLElement });
          await waitUntil({
            message: 'The plugin\'s own Don\'t show again button runs',
            predicate: () => dismissed.length > 0,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
          const dismissedByOwnButton = [...dismissed];
          const isShownAfterOwnNeverShowAgain = notice.messageEl.isConnected;
          const textAfterOwnNeverShowAgain = notice.messageEl.textContent;

          await clickElement({ element: neverShowAnyAgainButton as HTMLElement });
          await waitUntil({
            message: 'Don\'t show any again closes the notice',
            predicate: () => dismissed.length > dismissedByOwnButton.length && !notice.messageEl.isConnected,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          return {
            dismissed,
            dismissedByOwnButton,
            isShownAfterNeverShowAnyAgain: notice.messageEl.isConnected,
            isShownAfterOwnNeverShowAgain,
            isShownAfterWhatsNew,
            opened,
            text,
            textAfterOwnNeverShowAgain,
            textAfterWhatsNew
          };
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
    expect(result.dismissedByOwnButton).toEqual(['b']);
    expect(result.isShownAfterOwnNeverShowAgain).toBe(true);
    expect(result.textAfterOwnNeverShowAgain).not.toContain('Changelog test b');
    expect(result.textAfterOwnNeverShowAgain).toContain('Changelog test c');
    expect(result.dismissed).toEqual(['b', 'c', 'd']);
    expect(result.isShownAfterNeverShowAnyAgain).toBe(false);
  });

  it('should let a plugin updated later join the notice that is still open', async () => {
    // Under the transport's ~30s per-closure cap, not at it: five waits of 4 s each.
    const result = await evalInObsidian({
      async callback({ lib: { clickElement, flushChangelogNotices, noopAsync, queueChangelogNotice, waitUntil } }): Promise<JoinRunResult> {
        const WAIT_TIMEOUT_IN_MILLISECONDS = 4000;
        const NAME_PREFIX = 'Changelog join test';

        function findNotices(): HTMLElement[] {
          return [...activeDocument.querySelectorAll<HTMLElement>('.notice')].filter((el) => el.textContent.includes(NAME_PREFIX));
        }

        function getOnlyNotice(): HTMLElement {
          const [noticeEl, ...otherNotices] = findNotices();
          if (!noticeEl || otherNotices.length > 0) {
            throw new Error(`Expected one notice, got ${String(findNotices().length)}.`);
          }
          return noticeEl;
        }

        function update(id: string): void {
          queueChangelogNotice({
            neverShowAgain: noopAsync,
            openChangelog: noopAsync,
            pluginId: `changelog-join-test-${id}`,
            pluginName: `${NAME_PREFIX} ${id}`,
            version: '2.0.0'
          });
          flushChangelogNotices();
        }

        try {
          update('b');
          update('a');
          await waitUntil({ message: 'The replaced notice leaves', predicate: () => findNotices().length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          const textAfterJoin = getOnlyNotice().textContent;

          const whatsNewButton = [...getOnlyNotice().querySelectorAll('button')].find((el) => el.textContent === 'What\'s new');
          if (!whatsNewButton) {
            throw new Error('No What\'s new button.');
          }
          // Obsidian slides a new notice in from `translateX(350px)`; a click during the slide misses the button.
          let lastLeft = NaN;
          await waitUntil({
            message: 'The notice finishes sliding in',
            predicate: () => {
              const { left } = whatsNewButton.getBoundingClientRect();
              const isSettled = left === lastLeft;
              lastLeft = left;
              return isSettled;
            },
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
          await clickElement({ element: whatsNewButton });
          await waitUntil({
            message: 'What\'s new takes its plugin off the notice',
            predicate: () => !getOnlyNotice().textContent.includes(`${NAME_PREFIX} a`),
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });
          update('c');
          await waitUntil({ message: 'The replaced notice leaves', predicate: () => findNotices().length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          const textAfterWhatsNew = getOnlyNotice().textContent;

          // A click on the notice closes it, and the next plugin updates while it still fades out.
          getOnlyNotice().click();
          update('d');
          await waitUntil({ message: 'The closed notice leaves', predicate: () => findNotices().length === 1, timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS });
          return { textAfterClose: getOnlyNotice().textContent, textAfterJoin, textAfterWhatsNew };
        } finally {
          for (const noticeEl of findNotices()) {
            noticeEl.click();
          }
        }
      }
    });

    const FOOTER_TEXT = 'CloseDon\'t show any again';
    const [a, b, c] = ['a', 'b', 'c'].map((id) => `Changelog join test ${id} updated to 2.0.0.What's newDon't show again`);
    expect(result).toEqual({
      textAfterClose: 'Changelog join test d updated to 2.0.0.What\'s newCloseDon\'t show again',
      textAfterJoin: `${String(a)}${String(b)}${FOOTER_TEXT}`,
      textAfterWhatsNew: `${String(b)}${String(c)}${FOOTER_TEXT}`
    });
  });
});
