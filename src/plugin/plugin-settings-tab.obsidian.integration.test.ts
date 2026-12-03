/**
 * @file
 *
 * Integration tests for {@link PluginSettingsTabBase}'s declarative rendering against a live Obsidian.
 *
 * The unit tests assert the definitions the tab produces; only a real Obsidian can confirm that it renders
 * them the way the migration assumes. Each test here reproduces one of the migration patterns the downstream
 * plugin settings tabs actually use:
 *
 * - a dependent `disabled` predicate re-evaluated by `refreshDomState()` — the dominant pattern, and the one
 *   that relies on Obsidian honouring `disabled` on a `render` row, which its own typings do not declare;
 * - rows added and removed across `refresh()`, the case that genuinely needs a full re-render;
 * - `settingGroupEx` headings plus a row whose `Setting` is adopted into a {@link SettingEx}, so the custom
 *   components this library adds and {@link PluginSettingsTabBase.bind} keep working inside a declarative row;
 * - the legacy fallback, so a tab that has not migrated keeps rendering imperatively;
 * - a bound control's validation message, shown as the row error core's `Setting.setErrorMessage` shows, which only
 *   core's own stylesheet can confirm.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import type { SettingDefinitionItem } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { PluginSettingsComponentBase } from '../components/plugin-settings-component.ts';

interface AddRemoveRowsResult {
  readonly namesAfterAdd: string[];
  readonly namesAfterRemove: string[];
  readonly namesInitially: string[];
}

interface DependentDisabledResult {
  readonly isComponentDisabledAfter: boolean;
  readonly isComponentDisabledBefore: boolean;
  readonly isRowDisabledAfter: boolean;
  readonly isRowDisabledBefore: boolean;
  readonly isSameRowElement: boolean;
}

interface DisabledProbe {
  readonly disabled: boolean;
}

interface GroupResult {
  readonly boundInputValue: null | string;
  readonly headings: string[];
  readonly isSettingEx: boolean;
  readonly rowNames: string[];
}

interface LegacyFallbackResult {
  readonly hasLegacyContent: boolean;
  readonly settingItemsLength: number;
}

interface RowErrorResult {
  readonly boundErrorColor: string;
  readonly boundErrorFlexBasis: string;
  readonly boundErrorText: null | string;
  readonly coreErrorColor: string;
  readonly coreErrorFlexBasis: string;
  readonly isBoundRowInvalid: boolean;
  readonly isTooltipShown: boolean;
}

describe('PluginSettingsTabBase declarative rendering', () => {
  it('should re-evaluate a dependent disabled predicate on refreshDomState without re-rendering the row', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<DependentDisabledResult> {
        const {
          castTo,
          noopAsync,
          PluginSettingsTabBase
        } = lib;

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly enabled: boolean;
        }

        const plugin = Object.values(app.plugins.plugins)[0];
        if (!plugin) {
          throw new Error('no plugin available to host the settings tab');
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { enabled: false },
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          settingsState: {
            effectiveValues: { enabled: false },
            inputValues: { enabled: false },
            validationMessages: { enabled: '' }
          }
        });

        let isDependentDisabled = false;
        // Assigned only inside the `render` closure, so the annotation has to be widened at the initializer
        // or control-flow analysis narrows every read to `never`.
        let dependentComponent = null as DisabledProbe | null;

        class DependentTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [
              this.settingEx({
                name: 'Controller',
                render: (setting) => {
                  setting.addToggle((toggle) => {
                    toggle.setValue(false);
                  });
                }
              }),
              this.settingEx({
                disabled: () => isDependentDisabled,
                name: 'Dependent',
                render: (setting) => {
                  setting.addText((text) => {
                    text.setValue('x');
                  });
                  dependentComponent = castTo<DisabledProbe>(setting.components[0]);
                }
              })
            ];
          }
        }

        const tab = new DependentTab({ plugin, pluginSettingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);
        await settle();

        const rowElementBefore = findRowEl();
        const isRowDisabledBefore = rowElementBefore.hasClass('is-disabled');
        const isComponentDisabledBefore = dependentComponent?.disabled ?? false;

        // The pattern the plugins use: flip the state a dependent row's predicate reads, then ask Obsidian to
        // re-evaluate the predicates in place.
        isDependentDisabled = true;
        tab.refreshDomState();
        await settle();

        const rowElementAfter = findRowEl();
        const result2: DependentDisabledResult = {
          isComponentDisabledAfter: dependentComponent?.disabled ?? false,
          isComponentDisabledBefore,
          isRowDisabledAfter: rowElementAfter.hasClass('is-disabled'),
          isRowDisabledBefore,
          isSameRowElement: rowElementBefore === rowElementAfter
        };

        app.setting.close();
        app.setting.removeSettingTab(tab);

        return result2;

        function findRowEl(): HTMLElement {
          const rowEl = [...tab.containerEl.querySelectorAll<HTMLElement>('.setting-item')]
            .find((element) => element.querySelector('.setting-item-name')?.textContent === 'Dependent');
          if (!rowEl) {
            throw new Error('the dependent row was not rendered');
          }
          return rowEl;
        }

        async function settle(): Promise<void> {
          const SETTLE_DELAY_IN_MILLISECONDS = 300;
          await sleep(SETTLE_DELAY_IN_MILLISECONDS);
        }
      }
    });

    expect(result.isRowDisabledBefore).toBe(false);
    expect(result.isComponentDisabledBefore).toBe(false);
    expect(result.isRowDisabledAfter).toBe(true);
    // `Setting.setDisabled` propagates to every component registered on the row, so a single row-level
    // predicate covers the component-level `setDisabled` the plugins do today.
    expect(result.isComponentDisabledAfter).toBe(true);
    // `refreshDomState` toggles the rendered DOM in place — the row is not rebuilt.
    expect(result.isSameRowElement).toBe(true);
  });

  it('should add and remove rows on refresh', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<AddRemoveRowsResult> {
        const {
          castTo,
          noopAsync,
          PluginSettingsTabBase
        } = lib;

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly enabled: boolean;
        }

        const plugin = Object.values(app.plugins.plugins)[0];
        if (!plugin) {
          throw new Error('no plugin available to host the settings tab');
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { enabled: false },
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          settingsState: {
            effectiveValues: { enabled: false },
            inputValues: { enabled: false },
            validationMessages: { enabled: '' }
          }
        });

        let hasExtraRow = false;

        class StructuralTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [
              this.settingEx({
                name: 'Always',
                render: (setting) => {
                  setting.addToggle((toggle) => {
                    toggle.setValue(true);
                  });
                }
              }),
              ...(hasExtraRow
                ? [this.settingEx({
                  name: 'Extra',
                  render: (setting) => {
                    setting.addText((text) => {
                      text.setValue('extra');
                    });
                  }
                })]
                : [])
            ];
          }
        }

        const tab = new StructuralTab({ plugin, pluginSettingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);
        await settle();

        const namesInitially = readRowNames();

        hasExtraRow = true;
        tab.refresh();
        await settle();
        const namesAfterAdd = readRowNames();

        hasExtraRow = false;
        tab.refresh();
        await settle();
        const namesAfterRemove = readRowNames();

        app.setting.close();
        app.setting.removeSettingTab(tab);

        return {
          namesAfterAdd,
          namesAfterRemove,
          namesInitially
        };

        function readRowNames(): string[] {
          return [...tab.containerEl.querySelectorAll('.setting-item-name')].map((element) => element.textContent);
        }

        async function settle(): Promise<void> {
          const SETTLE_DELAY_IN_MILLISECONDS = 300;
          await sleep(SETTLE_DELAY_IN_MILLISECONDS);
        }
      }
    });

    expect(result.namesInitially).toEqual(['Always']);
    expect(result.namesAfterAdd).toEqual(['Always', 'Extra']);
    expect(result.namesAfterRemove).toEqual(['Always']);
  });

  it('should render settingGroupEx groups and adopt the row into a SettingEx', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<GroupResult> {
        const {
          castTo,
          noopAsync,
          PluginSettingsTabBase,
          SettingEx
        } = lib;

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly count: number;
        }

        const PROBE_COUNT = 42;

        const plugin = Object.values(app.plugins.plugins)[0];
        if (!plugin) {
          throw new Error('no plugin available to host the settings tab');
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { count: 0 },
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          setProperty: castTo<PluginSettingsComponentBase<ProbeSettings>['setProperty']>(() => Promise.resolve('')),
          settingsState: {
            effectiveValues: { count: PROBE_COUNT },
            inputValues: { count: PROBE_COUNT },
            validationMessages: { count: '' }
          }
        });

        let isSettingEx = false;

        class GroupedTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [
              this.settingGroupEx({
                heading: 'Numbers',
                items: [
                  this.settingEx({
                    name: 'Count',
                    render: (setting) => {
                      isSettingEx = setting instanceof SettingEx;
                      // `addNumber` exists only on SettingEx — this is the adoption under test.
                      setting.addNumber((numberComponent) => {
                        this.bind({ propertyName: 'count', valueComponent: numberComponent });
                      });
                    }
                  })
                ]
              })
            ];
          }
        }

        const tab = new GroupedTab({ plugin, pluginSettingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);
        await settle();

        const result2: GroupResult = {
          boundInputValue: tab.containerEl.querySelector<HTMLInputElement>('input[type="number"]')?.value ?? null,
          headings: [...tab.containerEl.querySelectorAll(':scope .setting-item-heading .setting-item-name')].map((element) => element.textContent),
          isSettingEx,
          rowNames: [...tab.containerEl.querySelectorAll(':scope .setting-item:not(.setting-item-heading) .setting-item-name')].map((element) => element.textContent)
        };

        app.setting.close();
        app.setting.removeSettingTab(tab);

        return result2;

        async function settle(): Promise<void> {
          const SETTLE_DELAY_IN_MILLISECONDS = 300;
          await sleep(SETTLE_DELAY_IN_MILLISECONDS);
        }
      }
    });

    expect(result.isSettingEx).toBe(true);
    expect(result.headings).toContain('Numbers');
    expect(result.rowNames).toContain('Count');
    expect(result.boundInputValue).toBe('42');
  });

  it('should fall back to displayLegacy when the tab provides no definitions', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<LegacyFallbackResult> {
        const {
          castTo,
          noopAsync,
          PluginSettingsTabBase
        } = lib;

        const LEGACY_CLASS = 'probe-legacy-content';

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly enabled: boolean;
        }

        const plugin = Object.values(app.plugins.plugins)[0];
        if (!plugin) {
          throw new Error('no plugin available to host the settings tab');
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { enabled: false },
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          settingsState: {
            effectiveValues: { enabled: false },
            inputValues: { enabled: false },
            validationMessages: { enabled: '' }
          }
        });

        class LegacyTab extends PluginSettingsTabBase<ProbeSettings> {
          public override displayLegacy(): void {
            super.displayLegacy();
            this.containerEl.createDiv({
              cls: LEGACY_CLASS,
              text: 'legacy-content'
            });
          }
        }

        const tab = new LegacyTab({ plugin, pluginSettingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);
        await settle();

        const result2: LegacyFallbackResult = {
          hasLegacyContent: tab.containerEl.querySelector(`.${LEGACY_CLASS}`) !== null,
          settingItemsLength: tab.settingItems.length
        };

        app.setting.close();
        app.setting.removeSettingTab(tab);

        return result2;

        async function settle(): Promise<void> {
          const SETTLE_DELAY_IN_MILLISECONDS = 300;
          await sleep(SETTLE_DELAY_IN_MILLISECONDS);
        }
      }
    });

    expect(result.hasLegacyContent).toBe(true);
    expect(result.settingItemsLength).toBe(0);
  });

  it('should show the validation message of a bound control as the row error, styled by core like setErrorMessage', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib }): Promise<RowErrorResult> {
        const {
          castTo,
          noopAsync,
          PluginSettingsTabBase,
          waitUntil
        } = lib;

        const WAIT_TIMEOUT_IN_MILLISECONDS = 12_000;
        const VALIDATION_MESSAGE = 'Name is required';

        interface AsyncEventSourceStub {
          readonly offref: () => void;
        }

        interface EventReferenceStub {
          readonly asyncEventSource: AsyncEventSourceStub;
        }

        interface ProbeSettings {
          readonly name: string;
        }

        const plugin = Object.values(app.plugins.plugins)[0];
        if (!plugin) {
          throw new Error('no plugin available to host the settings tab');
        }

        const pluginSettingsComponent = castTo<PluginSettingsComponentBase<ProbeSettings>>({
          defaultSettings: { name: 'default' },
          on: castTo<PluginSettingsComponentBase<ProbeSettings>['on']>((): EventReferenceStub => ({ asyncEventSource: { offref: () => undefined } })),
          saveToFile: () => noopAsync(),
          setProperty: castTo<PluginSettingsComponentBase<ProbeSettings>['setProperty']>(() => Promise.resolve('')),
          settingsState: {
            effectiveValues: { name: '' },
            inputValues: { name: '' },
            validationMessages: { name: VALIDATION_MESSAGE }
          }
        });

        class RowErrorTab extends PluginSettingsTabBase<ProbeSettings> {
          public override getSettingDefinitionItems(): SettingDefinitionItem[] {
            return [
              this.settingEx({
                name: 'Bound',
                render: (setting) => {
                  setting.addText((text) => {
                    this.bind({ propertyName: 'name', valueComponent: text });
                  });
                }
              }),
              this.settingEx({
                name: 'Core',
                render: (setting) => {
                  setting.addText((text) => {
                    text.setValue('x');
                  });
                  setting.setErrorMessage(VALIDATION_MESSAGE);
                }
              })
            ];
          }
        }

        const tab = new RowErrorTab({ plugin, pluginSettingsComponent });
        app.setting.open();
        app.setting.addSettingTab(tab);
        app.setting.openTab(tab);

        try {
          // `bind` applies the stored message after a 100 ms debounce and an animation frame.
          await waitUntil({
            message: 'the bound row shows its validation message as a row error',
            predicate: () => findRowEl('Bound')?.querySelector('.setting-item-error')?.textContent === VALIDATION_MESSAGE,
            timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
          });

          const boundRowEl = findRowEl('Bound');
          const boundErrorEl = boundRowEl?.querySelector<HTMLElement>('.setting-item-error') ?? null;
          const coreErrorEl = findRowEl('Core')?.querySelector<HTMLElement>('.setting-item-error') ?? null;
          if (!boundErrorEl || !coreErrorEl) {
            throw new Error('a row error element was not rendered');
          }

          const boundStyle = boundErrorEl.win.getComputedStyle(boundErrorEl);
          const coreStyle = coreErrorEl.win.getComputedStyle(coreErrorEl);
          const tooltipEl = boundRowEl?.querySelector<HTMLElement>('.tooltip-validator') ?? null;

          return {
            boundErrorColor: boundStyle.color,
            boundErrorFlexBasis: boundStyle.flexBasis,
            boundErrorText: boundErrorEl.textContent,
            coreErrorColor: coreStyle.color,
            coreErrorFlexBasis: coreStyle.flexBasis,
            isBoundRowInvalid: boundRowEl?.hasClass('is-invalid') ?? false,
            isTooltipShown: tooltipEl?.isShown() ?? false
          };
        } finally {
          app.setting.close();
          app.setting.removeSettingTab(tab);
        }

        function findRowEl(name: string): HTMLElement | null {
          return [...tab.containerEl.querySelectorAll<HTMLElement>('.setting-item')]
            .find((element) => element.querySelector('.setting-item-name')?.textContent === name) ?? null;
        }
      }
    });

    expect(result.boundErrorText).toBe('Name is required');
    expect(result.isBoundRowInvalid).toBe(true);
    expect(result.isTooltipShown).toBe(false);
    // Core's own `.setting-item-error` rules style the element exactly as they style `setErrorMessage`'s.
    expect(result.boundErrorColor).toBe(result.coreErrorColor);
    expect(result.boundErrorFlexBasis).toBe(result.coreErrorFlexBasis);
  });
});
