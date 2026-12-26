/**
 * @file
 *
 * This module defines a base class for creating plugin setting tabs in Obsidian.
 * It provides a utility method to bind value components to plugin settings and handle changes.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type { StringKeys } from '@mnaoumov/typescript-lib/type';
import type {
  Debouncer,
  Plugin,
  Setting,
  SettingDefinitionGroup,
  SettingDefinitionItem,
  SettingDefinitionRender,
  SettingGroup
} from 'obsidian';
import type {
  ConditionalKeys,
  Except,
  Promisable,
  ReadonlyDeep
} from 'type-fest';

import {
  convertAsyncToSync,
  invokeAsyncSafely
} from '@mnaoumov/typescript-lib/async';
import { mixinAsyncEvents } from '@mnaoumov/typescript-lib/async-events';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import {
  castTo,
  isDeepEqual,
  normalizeOptionalProperties
} from '@mnaoumov/typescript-lib/object-utils';
import {
  assertNonNullable,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import {
  debounce,
  PluginSettingTab,
  Setting as SettingClass,
  setTooltip
} from 'obsidian';

import type {
  CommandHandlerComponent,
  PaletteCommandInfo
} from '../command-handlers/command-handler-component.ts';
import type { CommandSwitches } from '../command-handlers/command-switches.ts';
import type {
  PluginSettingsComponentBase,
  PluginSettingsImportResult,
  ReadonlyPluginSettings,
  ReadonlyPluginSettingsState
} from '../components/plugin-settings-component.ts';
import type { ValueComponentWithChangeTracking } from '../setting-components/value-component-with-change-tracking.ts';
import type { SettingEx } from '../setting-ex.ts';
import type { SettingsPreset } from '../settings-presets.ts';
import type { SettingsRecoveryCopy } from '../settings-recovery.ts';
import type { ValidationMessageHolder } from '../validation.ts';

import { showAutoHideNotice } from '../auto-hide-notice.ts';
import {
  getChangelogUrl,
  isShowChangelogOn,
  ShowChangelogOn
} from '../changelog-notice.ts';
import { registerAsyncEvent } from '../components/async-events-component.ts';
import { ComponentEx } from '../components/component-ex.ts';
import { PluginSettingsImportError } from '../components/plugin-settings-component.ts';
import { CssClass } from '../css-class.ts';
import { t } from '../i18n/i18n.ts';
import { confirm } from '../modals/confirm.ts';
import { copyTextManually } from '../modals/copy-text-manually.ts';
import { prompt } from '../modals/prompt.ts';
import { shouldApplySettingsPreset } from '../modals/settings-preset-dialogs.ts';
import {
  formatKeptAt,
  selectSettingsRecoveryCopy,
  SettingsRecoveryCopyAction
} from '../modals/settings-recovery-copies.ts';
import { ensureWrapped } from '../setting-components/setting-component-wrapper.ts';
import { getTextBasedComponentValue } from '../setting-components/text-based-component.ts';
import { getValidatorComponent } from '../setting-components/validator-component.ts';
import {
  isInSettingRow,
  setSettingRowErrorMessage
} from '../setting-error-message.ts';
import { adoptSettingEx } from '../setting-ex.ts';
import {
  getRecommendedSettingsPreset,
  SettingsPresetError
} from '../settings-presets.ts';
import { isValidationMessageHolder } from '../validation.ts';
import { ChangelogNoticeController } from './changelog-notice-controller.ts';
import { CommandSwitchesController } from './command-switches-controller.ts';
import { addPluginCssClasses } from './plugin-context.ts';

/**
 * A context passed to the {@link PluginSettingsComponentBase.saveToFile} method.
 */
export const SAVE_TO_FILE_CONTEXT = 'PluginSettingsTab';

/**
 * The save context of a preset applied or undone from the `Quick setup` row ({@link PluginSettingsTabBase.quickSetupEx}).
 * It is not {@link SAVE_TO_FILE_CONTEXT}, so the tab re-renders.
 */
export const QUICK_SETUP_CONTEXT = 'PluginSettingsTab:quickSetup';

/**
 * The save context of a reset or an import made from the settings management row
 * ({@link PluginSettingsTabBase.settingsManagementEx}). It is not {@link SAVE_TO_FILE_CONTEXT}, so the tab re-renders.
 */
export const SETTINGS_MANAGEMENT_CONTEXT = 'PluginSettingsTab:settingsManagement';

/**
 * Options for `PluginSettingsTabBase.bind`.
 *
 * @typeParam T - The type of the settings property value.
 */
export interface BindOptions<T> {
  /**
   * A callback function that is called when the value of the component changes.
   */
  readonly onChanged?: (newValue: ReadonlyDeep<T>, oldValue: ReadonlyDeep<T>) => Promisable<void>;

  /**
   * Whether to reset the setting when the component value is empty.
   * Applicable only to text-based components.
   *
   * @default `true`
   */
  readonly shouldResetSettingWhenComponentIsEmpty?: boolean;

  /**
   * Whether to show the placeholder for default values.
   * Applicable only to text-based components.
   *
   * @default `true`
   */
  readonly shouldShowPlaceholderForDefaultValues?: boolean;

  /**
   * Whether to show the validation message when the component value is invalid.
   *
   * @default `true`
   */
  readonly shouldShowValidationMessage?: boolean;
}

/**
 * Extended options for `PluginSettingsTabBase.bind`.
 *
 * @typeParam PluginSettings - The plugin settings type.
 * @typeParam UIValue - The type of the UI component's value.
 * @typeParam PropertyName - The settings property name being bound.
 */
export interface BindOptionsExtended<
  PluginSettings extends object,
  UIValue,
  PropertyName extends StringKeys<PluginSettings>
> extends BindOptions<PluginSettings[PropertyName]> {
  /**
   * Converts the UI component's value back to the plugin settings value.
   *
   * @param uiValue - The value of the UI component.
   * @returns The value to set on the plugin settings.
   */
  readonly componentToPluginSettingsValueConverter: (uiValue: UIValue) => PluginSettings[PropertyName] | ValidationMessageHolder;

  /**
   * Converts the plugin settings value to the value used by the UI component.
   *
   * @param pluginSettingsValue - The value of the property in the plugin settings.
   * @returns The value to set on the UI component.
   */
  readonly pluginSettingsToComponentValueConverter: (pluginSettingsValue: ReadonlyDeep<PluginSettings[PropertyName]>) => UIValue;
}

/**
 * Parameters for {@link PluginSettingsTabBase.attachChangelogNotice}.
 */
export interface PluginSettingsTabBaseAttachChangelogNoticeParams {
  /**
   * Builds the link to the changelog, for a plugin whose changelog lives elsewhere, such as its documentation site.
   * Returning `null` falls back to `CHANGELOG.md` on GitHub.
   */
  readonly changelogUrlProvider?: ((version: string) => null | string) | undefined;

  /**
   * Which updates show a changelog notice while the user has not chosen.
   */
  readonly defaultShowChangelogOn: ShowChangelogOn;

  /**
   * The plugin's `owner/name` GitHub repository. Without it, the repository is looked up in Obsidian's community plugin
   * list when the user asks for the changelog.
   */
  readonly gitHubRepo?: string | undefined;
}

/**
 * Parameters for {@link PluginSettingsTabBase.attachCommandSwitches}.
 */
export interface PluginSettingsTabBaseAttachCommandSwitchesParams {
  /**
   * The component that registered the commands the switches list.
   */
  readonly commandHandlerComponent: CommandHandlerComponent;

  /**
   * Whether the commands are grouped under one submenu entry while the user has not chosen.
   */
  readonly defaultShouldAddCommandsToSubmenu: boolean;
}

/**
 * Extended params for {@link PluginSettingsTabBase.bind} with value converters.
 *
 * @typeParam PluginSettings - The plugin settings type.
 * @typeParam UIValue - The type of the UI component's value.
 * @typeParam TValueComponent - The type of the value component.
 * @typeParam PropertyName - The settings property name being bound.
 */
export interface PluginSettingsTabBaseBindExtendedParams<
  PluginSettings extends object,
  UIValue,
  TValueComponent,
  PropertyName extends StringKeys<PluginSettings>
> extends BindOptionsExtended<PluginSettings, UIValue, PropertyName> {
  /**
   * The property name of the plugin settings to bind to.
   */
  readonly propertyName: PropertyName;

  /**
   * The value component to bind.
   */
  readonly valueComponent: TValueComponent & ValueComponentWithChangeTracking<UIValue>;
}

/**
 * Params for {@link PluginSettingsTabBase.bind}.
 *
 * @typeParam PluginSettings - The plugin settings type.
 * @typeParam UIValue - The type of the UI component's value.
 * @typeParam TValueComponent - The type of the value component.
 */
export interface PluginSettingsTabBaseBindParams<
  PluginSettings extends object,
  UIValue,
  TValueComponent
> extends BindOptions<UIValue> {
  /**
   * The property of the plugin settings to bind to.
   */
  readonly propertyName: ConditionalKeys<PluginSettings, UIValue>;

  /**
   * The value component to bind.
   */
  readonly valueComponent: TValueComponent & ValueComponentWithChangeTracking<UIValue>;
}

/**
 * Params for creating a {@link PluginSettingsTabBase}.
 *
 * @typeParam PluginSettings - The plugin settings type.
 */
export interface PluginSettingsTabBaseConstructorParams<PluginSettings extends object> {
  /**
   * The plugin instance (needed by Obsidian's PluginSettingTab).
   */
  readonly plugin: Plugin;

  /**
   * The settings component.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<PluginSettings>;
}

/**
 * Params for {@link PluginSettingsTabBase.settingEx}.
 */
export interface PluginSettingsTabBaseSettingExParams {
  /**
   * Additional search terms for the setting.
   */
  readonly aliases?: string[];

  /**
   * The description of the setting. Used for rendering; the text content of a fragment is used for search.
   */
  readonly desc?: DocumentFragment | string;

  /**
   * Whether the setting row is disabled.
   *
   * A function form is re-evaluated on every render AND on every {@link PluginSettingsTabBase.refreshDomState}
   * call, so it can reflect runtime state. Obsidian applies it with `Setting.setDisabled`, which disables the
   * row and every component registered on it.
   */
  readonly disabled?: (() => boolean) | boolean;

  /**
   * The display name of the setting. Used for rendering and search.
   */
  readonly name: string;

  /**
   * Renders the setting row imperatively, typically via the {@link SettingEx} adders and
   * {@link PluginSettingsTabBase.bind}.
   *
   * The setting Obsidian creates for the row is adopted into a {@link SettingEx} before it is handed over, so
   * an imperative row body carries over unchanged. May return a cleanup function, invoked before the row is
   * torn down or re-rendered.
   *
   * @param setting - The setting to render into.
   * @param group - The group the setting belongs to.
   * @returns An optional cleanup function.
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- Mirrors Obsidian's `SettingDefinitionRender.render`, whose cleanup function is optional.
  readonly render: (setting: SettingEx, group: SettingGroup) => (() => void) | void;

  /**
   * Controls whether the setting is included in the settings search. Defaults to `true`.
   */
  readonly searchable?: (() => boolean) | boolean;

  /**
   * Controls whether the setting row is rendered. A function form is re-evaluated on every render and on
   * every {@link PluginSettingsTabBase.refreshDomState} call. Defaults to `true`.
   */
  readonly visible?: (() => boolean) | boolean;
}

/**
 * Params for {@link PluginSettingsTabBase.settingGroupEx}.
 *
 * Every member of {@link SettingDefinitionGroup} except its discriminator, which
 * {@link PluginSettingsTabBase.settingGroupEx} sets.
 */
export type PluginSettingsTabBaseSettingGroupExParams = Except<SettingDefinitionGroup, 'type'>;

interface AttachedChangelogNotice {
  readonly controller: ChangelogNoticeController;
  readonly params: PluginSettingsTabBaseAttachChangelogNoticeParams;
}

/**
 * A section the library adds to the tab (`Commands and menus`, `Updates`), rendered declaratively or imperatively
 * alike.
 */
interface LibrarySection {
  readonly heading: string;
  readonly rows: readonly LibrarySectionRow[];
}

/**
 * A row of a {@link LibrarySection}.
 */
interface LibrarySectionRow {
  readonly desc: string;
  readonly name: string;
  readonly render: (setting: SettingEx) => void;
}

/**
 * Implementation params for {@link PluginSettingsTabBase.bind}.
 *
 * @typeParam PluginSettings - The plugin settings type.
 * @typeParam UIValue - The type of the UI component's value.
 * @typeParam TValueComponent - The type of the value component.
 * @typeParam PropertyName - The settings property name being bound.
 */
interface PluginSettingsTabBaseBindImplParams<
  PluginSettings extends object,
  UIValue,
  TValueComponent,
  PropertyName extends StringKeys<PluginSettings>
> extends BindOptions<PluginSettings[PropertyName]> {
  /**
   * The property name of the plugin settings to bind to.
   */
  readonly propertyName: PropertyName;

  /**
   * The value component to bind.
   */
  readonly valueComponent: TValueComponent & ValueComponentWithChangeTracking<UIValue>;
}

interface PluginSettingsTabBaseEventMap {
  readonly validationMessageChanged: [propertyName: string, validationMessage: string];
}

/**
 * Parameters for {@link PluginSettingsTabBase.onSaveSettings}.
 *
 * @typeParam PluginSettings - The type of the plugin settings.
 */
interface PluginSettingsTabBaseOnSaveSettingsParams<PluginSettings extends object> {
  /**
   * The save context.
   */
  readonly context: unknown;

  /**
   * The new settings state.
   */
  readonly newState: ReadonlyPluginSettingsState<PluginSettings>;

  /**
   * The old settings state.
   */
  readonly oldState: ReadonlyPluginSettingsState<PluginSettings>;
}

/**
 * Params for {@link PluginSettingsTabBase.renderSettingEx}.
 */
interface PluginSettingsTabBaseRenderSettingExParams {
  /**
   * The group the row belongs to.
   */
  readonly group: SettingGroup;

  /**
   * The setting Obsidian created for the row.
   */
  readonly setting: Setting;

  /**
   * The params the row was declared with.
   */
  readonly settingExParams: PluginSettingsTabBaseSettingExParams;
}

/**
 * Constructor params for {@link PluginSettingsTabEventsComponent}.
 *
 * @typeParam PluginSettings - The plugin settings type.
 */
interface PluginSettingsTabEventsComponentConstructorParams<PluginSettings extends object> {
  /**
   * Called when the plugin settings are loaded.
   */
  readonly onLoadSettings: (loadedState: ReadonlyPluginSettingsState<PluginSettings>, isInitialLoad: boolean) => Promisable<void>;

  /**
   * Called when the plugin settings are saved.
   */
  readonly onSaveSettings: (
    newState: ReadonlyPluginSettingsState<PluginSettings>,
    oldState: ReadonlyPluginSettingsState<PluginSettings>,
    context: unknown
  ) => Promisable<void>;

  /**
   * The settings component to subscribe to.
   */
  readonly pluginSettingsComponent: PluginSettingsComponentBase<PluginSettings>;
}

/**
 * Owns the tab's subscriptions to the settings component.
 *
 * The subscriptions live in {@link onload} rather than at each render, so that a load/unload pair registers
 * them exactly once. Registering them per render instead would accumulate a fresh pair on every render cycle,
 * because {@link ComponentEx.load} early-returns once the component is loaded and nothing resets in between.
 *
 * @typeParam PluginSettings - The plugin settings type.
 */
class PluginSettingsTabEventsComponent<PluginSettings extends object> extends ComponentEx {
  private readonly params: PluginSettingsTabEventsComponentConstructorParams<PluginSettings>;

  /**
   * Creates a new component.
   *
   * @param params - The params.
   */
  public constructor(params: PluginSettingsTabEventsComponentConstructorParams<PluginSettings>) {
    super();
    this.params = params;
  }

  /**
   * Subscribes to the settings component's events.
   */
  public override onload(): void {
    super.onload();
    const { pluginSettingsComponent } = this.params;
    registerAsyncEvent(this, pluginSettingsComponent.on('loadSettings', (loadedState, isInitialLoad) => this.params.onLoadSettings(loadedState, isInitialLoad)));
    registerAsyncEvent(this, pluginSettingsComponent.on('saveSettings', (newState, oldState, context) => this.params.onSaveSettings(newState, oldState, context)));
  }
}

/**
 * Base class for creating plugin settings tabs in Obsidian.
 * Provides a method for binding value components to plugin settings and handling changes.
 *
 * @typeParam PluginSettings - The plugin settings type.
 */
export abstract class PluginSettingsTabBase<PluginSettings extends object> extends mixinAsyncEvents<PluginSettingsTabBaseEventMap>()(PluginSettingTab) {
  /**
   * Whether the plugin settings tab is open.
   *
   * @returns Whether the plugin settings tab is open.
   */
  public get isOpen(): boolean {
    return this._isOpen;
  }

  /**
   * The settings manager.
   */
  protected readonly pluginSettingsComponent: PluginSettingsComponentBase<PluginSettings>;

  /**
   * A debounce timeout for saving settings.
   *
   * @returns The debounce timeout for saving settings.
   */
  protected get saveSettingsDebounceTimeoutInMilliseconds(): number {
    const DEFAULT = 2000;
    return DEFAULT;
  }

  private _isOpen = false;
  private changelogNotice: AttachedChangelogNotice | null = null;
  private commandsSubscription: DisposableEx | null = null;
  private commandSwitchesController: CommandSwitchesController | null = null;
  private readonly component: PluginSettingsTabEventsComponent<PluginSettings>;
  private currentRenderComponent: ComponentEx | null = null;
  private readonly ownerPlugin: Plugin;
  private readonly refreshCommandsDebounced: Debouncer<[], void>;
  private readonly saveSettingsDebounced: Debouncer<[], void>;
  private selectedPresetId: null | string = null;

  private get pluginSettings(): ReadonlyPluginSettings<PluginSettings> {
    return this.pluginSettingsComponent.settingsState.inputValues;
  }

  /**
   * Creates a new plugin settings tab.
   *
   * @param params - The params.
   */
  public constructor(params: PluginSettingsTabBaseConstructorParams<PluginSettings>) {
    super(params.plugin.app, params.plugin);
    this.ownerPlugin = params.plugin;
    this.pluginSettingsComponent = params.pluginSettingsComponent;
    addPluginCssClasses(this.containerEl, CssClass.PluginSettingsTab);
    this.saveSettingsDebounced = debounce(
      convertAsyncToSync(() => this.pluginSettingsComponent.saveToFile(SAVE_TO_FILE_CONTEXT)),
      this.saveSettingsDebounceTimeoutInMilliseconds
    );
    // No delay: the timer only turns a batch of commands registered or removed together into one refresh.
    this.refreshCommandsDebounced = debounce(() => {
      this.refresh();
    }, 0);
    this.component = new PluginSettingsTabEventsComponent<PluginSettings>({
      onLoadSettings: (loadedState, isInitialLoad): Promisable<void> => this.onLoadSettings(loadedState, isInitialLoad),
      onSaveSettings: (newState, oldState, context): Promisable<void> => this.onSaveSettings({ context, newState, oldState }),
      pluginSettingsComponent: this.pluginSettingsComponent
    });
  }

  /**
   * Attaches the changelog notice state: the tab gains an `Updates` section that opens the changelog, and that
   * holds the `Show changelog on` setting, stored in the plugin's `data.json`. The returned
   * controller is what the changelog notice reads.
   *
   * `PluginSettingsTabComponent` calls it on load when its `shouldShowChangelogNotice` option is on; nothing else
   * should.
   *
   * @param params - The parameters.
   * @returns The controller.
   */
  public attachChangelogNotice(params: PluginSettingsTabBaseAttachChangelogNoticeParams): ChangelogNoticeController {
    const controller = new ChangelogNoticeController({
      defaultShowChangelogOn: params.defaultShowChangelogOn,
      pluginSettingsComponent: castTo<PluginSettingsComponentBase<object>>(this.pluginSettingsComponent)
    });
    this.changelogNotice = { controller, params };
    return controller;
  }

  /**
   * Attaches the user's command switches: the tab gains a `Commands and menus` section, stored in the plugin's
   * `data.json`, and the returned view is what the command handlers read at menu time.
   *
   * Obsidian keeps the definitions it read when the tab was added, so the tab is refreshed whenever a context-menu
   * command is registered or removed afterwards.
   *
   * `PluginSettingsTabComponent` calls it on load when its `shouldRegisterCommandSwitches` option is on; nothing
   * else should.
   *
   * @param params - The parameters.
   * @returns The switches.
   */
  public attachCommandSwitches(params: PluginSettingsTabBaseAttachCommandSwitchesParams): CommandSwitches {
    this.detachCommandSwitches();
    this.commandSwitchesController = new CommandSwitchesController({
      commandHandlerComponent: params.commandHandlerComponent,
      defaultShouldAddCommandsToSubmenu: params.defaultShouldAddCommandsToSubmenu,
      pluginSettingsComponent: castTo<PluginSettingsComponentBase<object>>(this.pluginSettingsComponent)
    });
    this.commandsSubscription = this.commandSwitchesController.onCommandsChanged(() => {
      this.refreshCommandsDebounced();
    });
    return this.commandSwitchesController;
  }

  /**
   * Binds a value component to a plugin setting.
   *
   * @typeParam UIValue - The type of the value of the UI component.
   * @typeParam TValueComponent - The type of the value component.
   * @param params - The params for binding the value component.
   * @returns The value component.
   */
  public bind<
    UIValue,
    TValueComponent
  >(
    params: PluginSettingsTabBaseBindParams<PluginSettings, UIValue, TValueComponent>
  ): TValueComponent;
  /**
   * Binds a value component to a plugin setting.
   *
   * @typeParam UIValue - The type of the value of the UI component.
   * @typeParam TValueComponent - The type of the value component.
   * @typeParam PropertyName - The property name of the plugin settings to bind to.
   * @param params - The params for binding the value component.
   * @returns The value component.
   */
  public bind<
    UIValue,
    TValueComponent,
    PropertyName extends StringKeys<PluginSettings>
  >(
    params: PluginSettingsTabBaseBindExtendedParams<PluginSettings, UIValue, TValueComponent, PropertyName>
  ): TValueComponent;
  /**
   * Binds a value component to a plugin setting.
   *
   * @typeParam UIValue - The type of the value of the UI component.
   * @typeParam TValueComponent - The type of the value component.
   * @typeParam PropertyName - The property name of the plugin settings to bind to.
   * @param params - The params for binding the value component.
   * @returns The value component.
   */
  public bind<
    UIValue,
    TValueComponent,
    PropertyName extends StringKeys<PluginSettings>
  >(
    params: PluginSettingsTabBaseBindImplParams<PluginSettings, UIValue, TValueComponent, PropertyName> // eslint-disable-line typescript-dev-toolkit/params-options-name-match -- bind overload shares the Bind* param family.
  ): TValueComponent {
    const {
      propertyName,
      valueComponent,
      ...options
    } = params;
    type PropertyType = PluginSettings[PropertyName];
    const DEFAULT_OPTIONS: Required<BindOptionsExtended<PluginSettings, UIValue, PropertyName>> = {
      componentToPluginSettingsValueConverter: (value: UIValue): PropertyType => value as PropertyType,
      onChanged: noop,
      pluginSettingsToComponentValueConverter: (value: ReadonlyDeep<PropertyType>): UIValue => value as UIValue,
      shouldResetSettingWhenComponentIsEmpty: true,
      shouldShowPlaceholderForDefaultValues: true,
      shouldShowValidationMessage: true
    };

    const optionsExtension: Required<BindOptionsExtended<PluginSettings, UIValue, PropertyName>> = { ...DEFAULT_OPTIONS, ...options };

    const validatorEl = getValidatorComponent(valueComponent)?.validatorEl;

    const textBasedComponent = getTextBasedComponentValue(valueComponent);

    const readonlyValue = this.getPluginSettingsProperty(propertyName);
    const defaults = this.pluginSettingsComponent.defaultSettings as PluginSettings;
    const defaultValue = defaults[propertyName];
    const defaultComponentValue = optionsExtension.pluginSettingsToComponentValueConverter(defaultValue as ReadonlyDeep<PropertyType>);
    textBasedComponent?.setPlaceholderValue(defaultComponentValue);

    let validationMessage: string;
    let tooltipEl: HTMLElement | null = null;
    let tooltipContentEl: HTMLElement | null = null;
    if (validatorEl) {
      const wrapper = ensureWrapped(validatorEl);
      tooltipEl = wrapper.createDiv();
      addPluginCssClasses(tooltipEl, [CssClass.Tooltip, CssClass.TooltipValidator]);
      tooltipContentEl = tooltipEl.createSpan();
      const tooltipArrowEl = tooltipEl.createDiv();
      addPluginCssClasses(tooltipArrowEl, CssClass.TooltipArrow);
      tooltipEl.hide();
      wrapper.append(tooltipEl);
    }

    registerAsyncEvent(
      this.getRenderComponent(),
      this.on('validationMessageChanged', (anotherPropertyName, anotherValidationMessage) => {
        if (propertyName !== anotherPropertyName) {
          return;
        }

        validationMessage = anotherValidationMessage;
        updateValidatorElementDebounced();
      })
    );

    let shouldEmptyOnBlur = false;
    let shouldRevertToDefaultValueOnBlur = false;

    if (textBasedComponent && optionsExtension.shouldShowPlaceholderForDefaultValues && isDeepEqual(readonlyValue, defaultValue)) {
      textBasedComponent.empty();
    } else {
      valueComponent.setValue(optionsExtension.pluginSettingsToComponentValueConverter(readonlyValue));
    }

    let shouldSkipOnChange = false;
    const UPDATE_VALIDATOR_EL_TIMEOUT_IN_MILLISECONDS = 100;
    const updateValidatorElementDebounced = debounce(() => {
      window.requestAnimationFrame(() => {
        updateValidatorEl();
      });
    }, UPDATE_VALIDATOR_EL_TIMEOUT_IN_MILLISECONDS);

    valueComponent.onChange(convertAsyncToSync(async (uiValue) => {
      if (shouldSkipOnChange) {
        shouldSkipOnChange = false;
        return;
      }

      shouldEmptyOnBlur = false;

      const oldValue = this.getPluginSettingsProperty(propertyName);
      let newValue: PropertyType | undefined;
      let shouldSetProperty = true;
      shouldRevertToDefaultValueOnBlur = !!textBasedComponent?.isEmpty() && optionsExtension.shouldResetSettingWhenComponentIsEmpty;
      if (shouldRevertToDefaultValueOnBlur) {
        newValue = defaultValue;
      } else {
        const convertedValue = optionsExtension.componentToPluginSettingsValueConverter(uiValue);
        if (isValidationMessageHolder(convertedValue)) {
          validationMessage = convertedValue.validationMessage;
          shouldSetProperty = false;
        } else {
          newValue = convertedValue;
        }
      }

      if (shouldSetProperty) {
        validationMessage = await this.pluginSettingsComponent.setProperty(propertyName, newValue as PluginSettings[PropertyName]);
        if (textBasedComponent && optionsExtension.shouldShowPlaceholderForDefaultValues && !textBasedComponent.isEmpty() && isDeepEqual(newValue, defaultValue)) {
          shouldEmptyOnBlur = true;
        }
      }

      updateValidatorElementDebounced();
      if (shouldSetProperty) {
        await optionsExtension.onChanged(newValue as ReadonlyDeep<PropertyType>, oldValue);
      }
      this.saveSettingsDebounced();
    }));

    validatorEl?.addEventListener('focus', () => {
      updateValidatorElementDebounced();
    });
    validatorEl?.addEventListener('blur', () => {
      updateValidatorElementDebounced();
    });
    validatorEl?.addEventListener('click', () => {
      window.requestAnimationFrame(() => {
        updateValidatorElementDebounced();
      });
    });

    const validationMessages = this.pluginSettingsComponent.settingsState.validationMessages as Record<string, string>;
    validationMessage = validationMessages[propertyName] ?? '';
    updateValidatorElementDebounced();

    return valueComponent;

    function updateValidatorEl(): void {
      if (!validatorEl?.isActiveElement()) {
        if (shouldEmptyOnBlur) {
          shouldEmptyOnBlur = false;

          if (!textBasedComponent?.isEmpty()) {
            shouldSkipOnChange = true;
            textBasedComponent?.empty();
          }
        } else if (shouldRevertToDefaultValueOnBlur) {
          shouldRevertToDefaultValueOnBlur = false;

          if (textBasedComponent?.isEmpty()) {
            shouldSkipOnChange = true;
            valueComponent.setValue(defaultComponentValue);
          }
        }
      }

      if (!validatorEl) {
        return;
      }

      assertNonNullable(tooltipContentEl);

      if (validationMessage === '') {
        validatorEl.setCustomValidity('');
        validatorEl.checkValidity();
        validationMessage = validatorEl.validationMessage;
      }

      validatorEl.setCustomValidity(validationMessage);
      if (optionsExtension.shouldShowValidationMessage) {
        // Inside a setting row the message goes where core's `Setting.setErrorMessage` puts it, under the control; the
        // floating tooltip is left for a control outside any row.
        const isShownInRow = isInSettingRow(validatorEl);
        setSettingRowErrorMessage(validatorEl, validationMessage);
        tooltipContentEl.textContent = isShownInRow ? '' : validationMessage;
        tooltipEl?.toggle(!isShownInRow && !!validationMessage);
      } else if (validationMessage) {
        setTooltip(validatorEl, validationMessage);
      }
    }
  }

  /**
   * Detaches the changelog notice state {@link attachChangelogNotice} attached, removing the section.
   */
  public detachChangelogNotice(): void {
    this.changelogNotice = null;
  }

  /**
   * Detaches the command switches {@link attachCommandSwitches} attached, removing the section.
   */
  public detachCommandSwitches(): void {
    this.commandSwitchesController = null;
    this.commandsSubscription?.dispose();
    this.commandsSubscription = null;
    this.refreshCommandsDebounced.cancel();
  }

  /**
   * Renders the plugin settings tab.
   *
   * An imperative tab gets the `Commands and menus` and `Updates` sections after whatever {@link displayLegacy}
   * rendered, while the command switches and the changelog notice are attached.
   */
  public override display(): void {
    this.displayLegacy();
    for (const section of this.getLibrarySections()) {
      new SettingClass(this.containerEl).setName(section.heading).setHeading();
      for (const row of section.rows) {
        row.render(adoptSettingEx(new SettingClass(this.containerEl).setName(row.name).setDesc(row.desc)));
      }
    }
  }

  /**
   * Legacy way to render the plugin settings tab imperatively.
   *
   * The pre-declarative fallback: Obsidian only calls it when {@link getSettingDefinitions} returns an empty
   * array, i.e. when the consumer has not overridden {@link getSettingDefinitionItems}. Such a consumer
   * overrides this method and builds the UI with {@link SettingEx} and {@link bind}.
   */
  public displayLegacy(): void {
    this.beginRenderCycle();
    this.containerEl.empty();
  }

  /**
   * Reads the value backing a native `control` setting definition.
   *
   * Obsidian calls it on every render of a `control`-type definition. The inherited implementation reads
   * `plugin.settings`, which a plugin built on {@link PluginSettingsComponentBase} never populates, so it is
   * routed to the settings component instead.
   *
   * @param key - The settings property name.
   * @returns The current value.
   */
  public override getControlValue(key: string): unknown {
    return this.getPluginSettingsProperty(castTo<StringKeys<PluginSettings>>(key));
  }

  /**
   * Returns the declarative setting definitions rendered by Obsidian 1.13+.
   *
   * Delegates to {@link getSettingDefinitionItems}. When a consumer has not overridden that hook it returns
   * an empty array, and Obsidian falls back to the imperative {@link displayLegacy} path.
   *
   * @returns The setting definitions.
   */
  public override getSettingDefinitions(): SettingDefinitionItem[] {
    const items = this.getSettingDefinitionItems();
    // An empty list is what makes Obsidian call `display()` instead, so an imperative tab gets the section there.
    if (items.length === 0) {
      return items;
    }

    return [
      ...items,
      ...this.getLibrarySections().map((section) =>
        this.settingGroupEx({
          heading: section.heading,
          items: section.rows.map((row) => this.settingEx(row))
        })
      )
    ];
  }

  /**
   * Hides the plugin settings tab.
   */
  public override hide(): void {
    super.hide();
    this.saveSettingsDebounced.cancel();
    this._isOpen = false;
    this.endRenderCycle();
    this.component.unload();
    invokeAsyncSafely(() => this.hideAsync());
  }

  /**
   * Async actions to perform when the settings tab is being hidden.
   *
   * @returns A {@link Promise} that resolves when the settings tab is hidden.
   */
  public async hideAsync(): Promise<void> {
    await this.pluginSettingsComponent.saveToFile(SAVE_TO_FILE_CONTEXT);
  }

  /**
   * Re-renders the settings tab after the underlying state changed.
   *
   * Rebuilds the definitions and re-renders, which covers both paths: Obsidian renders the declarative
   * definitions when {@link getSettingDefinitionItems} provides them, and falls back to
   * {@link displayLegacy} when it does not. Nothing is rendered while the tab is not the one on screen.
   *
   * Use it only for changes that alter the STRUCTURE of the tab — rows added or removed. When only a
   * {@link PluginSettingsTabBaseSettingExParams.disabled} / {@link PluginSettingsTabBaseSettingExParams.visible}
   * predicate has to be re-evaluated, call the much cheaper {@link refreshDomState} instead, which toggles the
   * rendered DOM in place.
   */
  public refresh(): void {
    this.update();
  }

  /**
   * Persists the value of a native `control` setting definition.
   *
   * The counterpart of {@link getControlValue}: it routes the write to the settings component instead of the
   * inherited `plugin.saveData` path, so validation, transformers and the debounced save all apply as they do
   * for a {@link bind}-ed component.
   *
   * @param key - The settings property name.
   * @param value - The value to persist.
   * @returns A {@link Promise} that resolves when the value is set.
   */
  public override async setControlValue(key: string, value: unknown): Promise<void> {
    type PropertyName = StringKeys<PluginSettings>;
    await this.pluginSettingsComponent.setProperty(castTo<PropertyName>(key), castTo<PluginSettings[PropertyName]>(value));
    this.saveSettingsDebounced();
  }

  /**
   * Shows the plugin settings tab.
   */
  public show(): void {
    this.app.setting.openTab(this);
  }

  /**
   * The declarative setting definitions for the tab (Obsidian 1.13+).
   *
   * Consumers override this, typically building each row with {@link settingEx} and {@link bind} and grouping
   * them with `settingGroupEx`. Returning an empty array — the default — makes Obsidian fall back to the
   * imperative {@link displayLegacy} path.
   *
   * MUST be a pure builder. Obsidian calls it when the tab is registered (`addSettingTab`), long before the
   * tab is ever opened, in order to index the settings for search. Anything with a side effect belongs inside
   * a row's {@link PluginSettingsTabBaseSettingExParams.render} callback, which runs only when the row is
   * actually rendered.
   *
   * @returns The setting definitions.
   */
  protected getSettingDefinitionItems(): SettingDefinitionItem[] {
    return [];
  }

  /**
   * Called when the plugin settings are loaded.
   *
   * @param _loadedState - The loaded settings state.
   * @param _isInitialLoad - Whether the settings are being loaded for the first time.
   * @returns A {@link Promise} that resolves when the settings are loaded.
   */
  protected async onLoadSettings(_loadedState: ReadonlyPluginSettingsState<PluginSettings>, _isInitialLoad: boolean): Promise<void> {
    this.refresh();
    await noopAsync();
  }

  /**
   * Builds the search-indexable `Quick setup` row, which applies one of the plugin's presets
   * ({@link PluginSettingsComponentBase.getPresets}). Add it to {@link getSettingDefinitionItems}, usually first.
   *
   * With one preset the row is a `Use recommended settings` button. With several it is a dropdown of them, the
   * description of the selected one, and an `Apply` button: selecting alone changes nothing. What would change is shown
   * first, and an `Undo` button is there while an applied preset can be undone. A plugin with no presets gets no row.
   *
   * @returns The setting definition.
   */
  protected quickSetupEx(): SettingDefinitionRender {
    return this.settingEx({
      aliases: this.pluginSettingsComponent.getPresets().map((preset) => preset.name),
      desc: this.getSelectedPreset()?.description ?? '',
      name: t(($) => $.obsidianLib.settingsPresets.quickSetup),
      render: (setting) => {
        this.renderQuickSetup(setting);
      }
    });
  }

  /**
   * Renders the `Quick setup` row into a setting. The imperative counterpart of {@link quickSetupEx}, for a tab built in
   * {@link displayLegacy}. With no presets the row is hidden.
   *
   * @param setting - The setting to render into.
   */
  protected renderQuickSetup(setting: Setting): void {
    const presets = this.pluginSettingsComponent.getPresets();
    const initialPreset = this.getSelectedPreset();
    if (!initialPreset) {
      setting.settingEl.hide();
      return;
    }

    let selectedPreset = initialPreset;
    setting
      .setName(t(($) => $.obsidianLib.settingsPresets.quickSetup))
      .setDesc(selectedPreset.description);
    if (presets.length > 1) {
      setting.addDropdown((dropdown) => {
        for (const preset of presets) {
          dropdown.addOption(preset.id, preset.name);
        }
        dropdown.setValue(selectedPreset.id);
        dropdown.onChange((presetId) => {
          this.selectedPresetId = presetId;
          selectedPreset = ensureNonNullable(presets.find((preset) => preset.id === presetId));
          setting.setDesc(selectedPreset.description);
        });
      });
    }
    setting.addButton((button) => {
      button
        .setButtonText(presets.length > 1 ? t(($) => $.obsidianLib.settingsPresets.apply) : t(($) => $.obsidianLib.settingsPresets.useRecommended))
        .setCta()
        .onClick(convertAsyncToSync(() => this.applyPreset(selectedPreset)));
    });
    if (this.pluginSettingsComponent.canUndoPreset) {
      setting.addButton((button) => {
        button
          .setButtonText(t(($) => $.obsidianLib.buttons.undo))
          .onClick(convertAsyncToSync(() => this.undoPreset()));
      });
    }
  }

  /**
   * Renders the settings management row into a setting: Reset to defaults, Export to clipboard and Import from
   * clipboard. The imperative counterpart of {@link settingsManagementEx}, for a tab built in {@link displayLegacy}.
   *
   * @param setting - The setting to render into.
   */
  protected renderSettingsManagement(setting: Setting): void {
    setting
      .setName(t(($) => $.obsidianLib.settingsManagement.name))
      .setDesc(t(($) => $.obsidianLib.settingsManagement.description));
    setting.addButton((button) => {
      button
        .setButtonText(t(($) => $.obsidianLib.settingsManagement.reset))
        .setDestructive()
        .onClick(convertAsyncToSync(() => this.resetSettingsToDefaults()));
    });
    setting.addButton((button) => {
      button
        .setButtonText(t(($) => $.obsidianLib.settingsManagement.export))
        .onClick(convertAsyncToSync(() => this.exportSettingsToClipboard()));
    });
    setting.addButton((button) => {
      button
        .setButtonText(t(($) => $.obsidianLib.settingsManagement.import))
        .onClick(convertAsyncToSync(() => this.importSettingsFromClipboard()));
    });
    // Only when this device keeps a recovery copy, so a plugin with none gains no button.
    invokeAsyncSafely(async () => {
      const copies = await this.pluginSettingsComponent.getRecoveryCopies();
      if (copies.length === 0) {
        return;
      }
      setting.addButton((button) => {
        button
          .setButtonText(t(($) => $.obsidianLib.settingsManagement.recoveryCopies, { count: copies.length }))
          .onClick(convertAsyncToSync(() => this.showRecoveryCopies()));
        button.setClass(CssClass.RecoveryCopiesButton);
      });
    });
  }

  /**
   * Revalidates the settings.
   *
   * @returns A {@link Promise} that resolves when the settings are revalidated.
   */
  protected async revalidate(): Promise<void> {
    const validationMessages = await this.pluginSettingsComponent.revalidate();
    await this.updateValidations(validationMessages);
  }

  /**
   * Builds a search-indexable declarative row that is rendered imperatively.
   *
   * The bridge between the declarative API and this library's imperative building blocks: Obsidian owns the row (so it
   * indexes it for search and evaluates its {@link PluginSettingsTabBaseSettingExParams.visible} /
   * {@link PluginSettingsTabBaseSettingExParams.disabled} predicates on every
   * {@link refreshDomState}), while {@link PluginSettingsTabBaseSettingExParams.render} fills it in with
   * {@link SettingEx} adders and {@link bind} exactly as an imperative tab would.
   *
   * @param params - The row params.
   * @returns The setting definition.
   */
  protected settingEx(params: PluginSettingsTabBaseSettingExParams): SettingDefinitionRender {
    return normalizeOptionalProperties<SettingDefinitionRender>({
      aliases: params.aliases,
      desc: params.desc,
      disabled: params.disabled,
      name: params.name,
      render: (setting: Setting, group: SettingGroup) => this.renderSettingEx({ group, setting, settingExParams: params }),
      searchable: params.searchable,
      visible: params.visible
    });
  }

  /**
   * Builds a declarative heading group.
   *
   * The declarative counterpart of `SettingGroupEx`: where that class appends a group to a container
   * imperatively, this returns the definition Obsidian renders, so a group-structured tab keeps its shape
   * after the migration.
   *
   * @param params - The group params.
   * @returns The group definition.
   */
  protected settingGroupEx(params: PluginSettingsTabBaseSettingGroupExParams): SettingDefinitionGroup {
    return normalizeOptionalProperties<SettingDefinitionGroup>({
      ...params,
      type: 'group'
    });
  }

  /**
   * Builds a search-indexable row that resets every setting to its default, and exports and imports the settings as
   * JSON through the clipboard. Add it to {@link getSettingDefinitionItems}, usually last.
   *
   * @returns The setting definition.
   */
  protected settingsManagementEx(): SettingDefinitionRender {
    return this.settingEx({
      desc: t(($) => $.obsidianLib.settingsManagement.description),
      name: t(($) => $.obsidianLib.settingsManagement.name),
      render: (setting) => {
        this.renderSettingsManagement(setting);
      }
    });
  }

  private async applyPreset(preset: SettingsPreset<PluginSettings>): Promise<void> {
    const changes = this.pluginSettingsComponent.getPresetChanges(preset);
    if (changes.length === 0) {
      showAutoHideNotice(t(($) => $.obsidianLib.settingsPresets.nothingToChange));
      return;
    }
    if (!await shouldApplySettingsPreset({ app: this.app, changes, presetName: preset.name })) {
      return;
    }

    try {
      await this.pluginSettingsComponent.applyPreset(preset, QUICK_SETUP_CONTEXT);
    } catch (error) {
      if (!(error instanceof SettingsPresetError)) {
        throw error;
      }
      // A duration of 0 keeps it on screen until the user clicks it.
      showAutoHideNotice(t(($) => $.obsidianLib.settingsPresets.refused, { message: error.message }), 0);
      return;
    }

    this.refresh();
    showAutoHideNotice(t(($) => $.obsidianLib.settingsPresets.applied));
  }

  private beginRenderCycle(): void {
    this.endRenderCycle();
    this.currentRenderComponent = this.createRenderComponent();
  }

  private changelogNoticeRows(changelogNotice: AttachedChangelogNotice): LibrarySectionRow[] {
    const { controller } = changelogNotice;
    return [{
      desc: t(($) => $.obsidianLib.changelogNotice.showChangelogOnDescription),
      name: t(($) => $.obsidianLib.changelogNotice.showChangelogOnName),
      render: (setting): void => {
        setting.addDropdown((dropdown) => {
          dropdown.addOptions({
            [ShowChangelogOn.EveryUpdate]: t(($) => $.obsidianLib.changelogNotice.everyUpdate),
            [ShowChangelogOn.MajorAndMinorUpdates]: t(($) => $.obsidianLib.changelogNotice.majorAndMinorUpdates),
            [ShowChangelogOn.MajorUpdates]: t(($) => $.obsidianLib.changelogNotice.majorUpdates),
            [ShowChangelogOn.Never]: t(($) => $.obsidianLib.changelogNotice.never)
          });
          dropdown.setValue(controller.showChangelogOn);
          dropdown.onChange((value) => {
            if (isShowChangelogOn(value)) {
              invokeAsyncSafely(() => controller.setShowChangelogOn(value));
            }
          });
        });
      }
    }, {
      desc: t(($) => $.obsidianLib.changelogNotice.changelogDescription, { version: this.ownerPlugin.manifest.version }),
      name: t(($) => $.obsidianLib.changelogNotice.changelogName),
      render: (setting): void => {
        setting.addButton((button) => {
          button.setButtonText(t(($) => $.obsidianLib.changelogNotice.whatsNew));
          button.onClick(convertAsyncToSync(async () => {
            await this.openChangelog(changelogNotice);
          }));
        });
      }
    }];
  }

  private commandSwitchesRows(controller: CommandSwitchesController): LibrarySectionRow[] {
    return [
      {
        desc: t(($) => $.obsidianLib.commandSwitches.submenuDescription),
        name: t(($) => $.obsidianLib.commandSwitches.submenuName),
        render: (setting): void => {
          setting.addToggle((toggle) => {
            toggle.setValue(controller.shouldAddCommandsToSubmenu);
            toggle.onChange((value) => {
              invokeAsyncSafely(() => controller.setShouldAddCommandsToSubmenu(value));
            });
          });
        }
      },
      {
        desc: t(($) => $.obsidianLib.commandSwitches.allCommandsDescription),
        name: t(($) => $.obsidianLib.commandSwitches.allCommandsName),
        render: (setting): void => {
          setting.addButton((button) => {
            button.setButtonText(t(($) => $.obsidianLib.commandSwitches.hideAll)).onClick(() => {
              this.saveCommandSwitchesAndRefresh(() => controller.hideAll());
            });
          });
          setting.addButton((button) => {
            button.setButtonText(t(($) => $.obsidianLib.commandSwitches.hideAllInPalette)).onClick(() => {
              this.saveCommandSwitchesAndRefresh(() => controller.hideAllInPalette());
            });
          });
          setting.addButton((button) => {
            button.setButtonText(t(($) => $.obsidianLib.commandSwitches.reset)).onClick(() => {
              this.saveCommandSwitchesAndRefresh(() => controller.reset());
            });
          });
        }
      },
      ...controller.getMenuCommands().map((menuCommand): LibrarySectionRow => ({
        desc: t(($) => $.obsidianLib.commandSwitches.commandDescription),
        name: menuCommand.name,
        render: (setting): void => {
          setting.addToggle((toggle) => {
            toggle.setValue(controller.isCommandShownInMenus(menuCommand.id));
            toggle.onChange((isShown) => {
              invokeAsyncSafely(() => controller.setCommandShownInMenus(menuCommand.id, isShown));
            });
          });
        }
      }))
    ];
  }

  private commandSwitchesSections(controller: CommandSwitchesController): LibrarySection[] {
    const paletteCommands = controller.getPaletteCommands();
    return [
      { heading: t(($) => $.obsidianLib.commandSwitches.heading), rows: this.commandSwitchesRows(controller) },
      {
        heading: t(($) => $.obsidianLib.commandSwitches.paletteHeading),
        rows: this.paletteCommandRows(controller, paletteCommands.filter((paletteCommand) => !paletteCommand.isCommunityCommand))
      },
      {
        heading: t(($) => $.obsidianLib.commandSwitches.communityPaletteHeading),
        rows: this.paletteCommandRows(controller, paletteCommands.filter((paletteCommand) => paletteCommand.isCommunityCommand))
      }
    ].filter((section) => section.rows.length > 0);
  }

  private async copyRecoveryCopyText(copy: SettingsRecoveryCopy): Promise<void> {
    try {
      // The clipboard of the focused window: a popout's document is the one that holds the focus.
      await activeWindow.navigator.clipboard.writeText(copy.rawText);
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.recoveryCopyTextCopied));
    } catch {
      await copyTextManually({
        app: this.app,
        message: t(($) => $.obsidianLib.settingsManagement.recoveryCopyCopyManuallyMessage),
        text: copy.rawText,
        title: t(($) => $.obsidianLib.settingsManagement.recoveryCopyCopyManuallyTitle)
      });
    }
  }

  private createRenderComponent(): ComponentEx {
    this._isOpen = true;
    this.component.load();
    return this.component.addChild(new ComponentEx());
  }

  private endRenderCycle(): void {
    const renderComponent = this.currentRenderComponent;
    if (!renderComponent) {
      return;
    }

    this.currentRenderComponent = null;
    this.component.removeChild(renderComponent);
  }

  private async exportSettingsToClipboard(): Promise<void> {
    const json = await this.pluginSettingsComponent.exportToJson();
    try {
      // The clipboard of the focused window: a popout's document is the one that holds the focus.
      await activeWindow.navigator.clipboard.writeText(json);
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.exported));
    } catch {
      await copyTextManually({
        app: this.app,
        message: t(($) => $.obsidianLib.settingsManagement.copyManuallyMessage),
        text: json,
        title: t(($) => $.obsidianLib.settingsManagement.copyManuallyTitle)
      });
    }
  }

  private getLibrarySections(): LibrarySection[] {
    const sections: LibrarySection[] = [];
    if (this.commandSwitchesController) {
      sections.push(...this.commandSwitchesSections(this.commandSwitchesController));
    }
    if (this.changelogNotice) {
      sections.push({ heading: t(($) => $.obsidianLib.changelogNotice.heading), rows: this.changelogNoticeRows(this.changelogNotice) });
    }
    return sections;
  }

  private getPluginSettingsProperty<PropertyName extends StringKeys<PluginSettings>>(
    propertyName: PropertyName
  ): ReadonlyDeep<PluginSettings[PropertyName]> {
    const settings = this.pluginSettings as PluginSettings;
    return settings[propertyName] as ReadonlyDeep<PluginSettings[PropertyName]>;
  }

  private getRenderComponent(): ComponentEx {
    this.currentRenderComponent ??= this.createRenderComponent();
    return this.currentRenderComponent;
  }

  private getSelectedPreset(): null | SettingsPreset<PluginSettings> {
    const presets = this.pluginSettingsComponent.getPresets();
    return presets.find((preset) => preset.id === this.selectedPresetId) ?? getRecommendedSettingsPreset(presets) ?? presets[0] ?? null;
  }

  private async importSettingsFromClipboard(): Promise<void> {
    const isConfirmed = await confirm({
      app: this.app,
      message: t(($) => $.obsidianLib.settingsManagement.importConfirmMessage),
      title: t(($) => $.obsidianLib.settingsManagement.importConfirmTitle)
    });
    if (!isConfirmed) {
      return;
    }

    let json: null | string;
    try {
      json = await activeWindow.navigator.clipboard.readText();
    } catch {
      // A device that refuses clipboard reads (mobile, a denied permission) still lets the user paste by hand.
      json = await prompt({
        app: this.app,
        title: t(($) => $.obsidianLib.settingsManagement.importPasteTitle)
      });
    }
    if (json === null) {
      return;
    }

    this.saveSettingsDebounced.cancel();
    let result: PluginSettingsImportResult;
    try {
      result = await this.pluginSettingsComponent.importFromJson(json, SETTINGS_MANAGEMENT_CONTEXT);
    } catch (error) {
      if (!(error instanceof PluginSettingsImportError)) {
        throw error;
      }
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.importFailed, { message: error.message }));
      return;
    }

    this.refresh();
    showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.imported));
    if (result.invalidPropertyNames.length > 0) {
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.importedInvalid, { propertyNames: result.invalidPropertyNames.join(', ') }));
    }
    if (result.unknownPropertyNames.length > 0) {
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.importedUnknown, { propertyNames: result.unknownPropertyNames.join(', ') }));
    }
  }

  private async onSaveSettings(params: PluginSettingsTabBaseOnSaveSettingsParams<PluginSettings>): Promise<void> {
    const {
      context,
      newState,
      oldState: _oldState
    } = params;
    if (context === SAVE_TO_FILE_CONTEXT) {
      await this.updateValidations(newState.validationMessages as Record<StringKeys<PluginSettings>, string>);
      return;
    }

    this.refresh();
  }

  /**
   * Opens what the update notice's `What's new` opens: the plugin's own release notes, else its changelog.
   *
   * @param changelogNotice - The attached changelog notice.
   */
  private async openChangelog(changelogNotice: AttachedChangelogNotice): Promise<void> {
    const { controller, params } = changelogNotice;
    const releaseNotesOpener = controller.releaseNotesOpener;
    if (releaseNotesOpener) {
      await releaseNotesOpener();
      return;
    }

    const { id, version } = this.ownerPlugin.manifest;
    window.open(
      await getChangelogUrl({
        changelogUrlProvider: params.changelogUrlProvider,
        gitHubRepo: params.gitHubRepo,
        pluginId: id,
        version
      }),
      '_blank'
    );
  }

  private paletteCommandRows(controller: CommandSwitchesController, paletteCommands: readonly PaletteCommandInfo[]): LibrarySectionRow[] {
    return paletteCommands.map((paletteCommand) => ({
      desc: t(($) => $.obsidianLib.commandSwitches.paletteCommandDescription),
      name: paletteCommand.name,
      render: (setting): void => {
        setting.addToggle((toggle) => {
          toggle.setValue(controller.isCommandShownInPalette(paletteCommand.id));
          toggle.onChange((isShown) => {
            invokeAsyncSafely(() => controller.setCommandShownInPalette(paletteCommand.id, isShown));
          });
        });
      }
    }));
  }

  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- Mirrors Obsidian's `SettingDefinitionRender.render`, whose cleanup function is optional.
  private renderSettingEx(params: PluginSettingsTabBaseRenderSettingExParams): (() => void) | void {
    const rowComponent = this.createRenderComponent();
    const previousRenderComponent = this.currentRenderComponent;
    this.currentRenderComponent = rowComponent;

    try {
      const cleanup = params.settingExParams.render(adoptSettingEx(params.setting), params.group);
      return () => {
        if (typeof cleanup === 'function') {
          cleanup();
        }

        this.component.removeChild(rowComponent);
      };
    } finally {
      this.currentRenderComponent = previousRenderComponent;
    }
  }

  private async resetSettingsToDefaults(): Promise<void> {
    const isConfirmed = await confirm({
      app: this.app,
      message: t(($) => $.obsidianLib.settingsManagement.resetConfirmMessage),
      title: t(($) => $.obsidianLib.settingsManagement.resetConfirmTitle)
    });
    if (!isConfirmed) {
      return;
    }

    this.saveSettingsDebounced.cancel();
    await this.pluginSettingsComponent.resetToDefaults(SETTINGS_MANAGEMENT_CONTEXT);
    // Also when nothing was saved: a value typed since the last save is in memory, and the rows must show the defaults.
    this.refresh();
    showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.resetDone));
  }

  private async restoreRecoveryCopy(copy: SettingsRecoveryCopy): Promise<void> {
    const isConfirmed = await confirm({
      app: this.app,
      message: t(($) => $.obsidianLib.settingsManagement.recoveryCopyRestoreConfirmMessage, { date: formatKeptAt(copy.keptAt) }),
      title: t(($) => $.obsidianLib.settingsManagement.recoveryCopyRestoreConfirmTitle)
    });
    if (!isConfirmed) {
      return;
    }

    this.saveSettingsDebounced.cancel();
    try {
      await this.pluginSettingsComponent.restoreRecoveryCopy(copy.id);
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error;
      }
      // The copy may have been dropped by a newer one, or be damaged: say why rather than fail silently.
      showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.recoveryCopyRestoreFailed, { message: error.message }));
      return;
    }

    this.refresh();
    showAutoHideNotice(t(($) => $.obsidianLib.settingsManagement.recoveryCopyRestored));
  }

  private saveCommandSwitchesAndRefresh(action: () => Promise<void>): void {
    invokeAsyncSafely(async () => {
      await action();
      this.refresh();
    });
  }

  private async showRecoveryCopies(): Promise<void> {
    const copies = await this.pluginSettingsComponent.getRecoveryCopies();
    const selection = await selectSettingsRecoveryCopy({ app: this.app, copies });
    if (!selection) {
      return;
    }

    if (selection.action === SettingsRecoveryCopyAction.Restore) {
      await this.restoreRecoveryCopy(selection.copy);
    } else {
      await this.copyRecoveryCopyText(selection.copy);
    }
  }

  private async undoPreset(): Promise<void> {
    const propertyNames = await this.pluginSettingsComponent.undoPreset(QUICK_SETUP_CONTEXT);
    this.refresh();
    showAutoHideNotice(propertyNames.length > 0 ? t(($) => $.obsidianLib.settingsPresets.undone) : t(($) => $.obsidianLib.settingsPresets.nothingToUndo));
  }

  private async updateValidations(validationMessages: Record<StringKeys<PluginSettings>, string>): Promise<void> {
    for (const [propertyName, validationMessage] of Object.entries(validationMessages)) {
      await this.triggerAsync('validationMessageChanged', propertyName, validationMessage as string);
    }
  }
}
