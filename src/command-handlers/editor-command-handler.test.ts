/**
 * @file
 *
 * Tests for {@link EditorCommandHandler}.
 */

import type { DisposableEx } from '@mnaoumov/typescript-lib/disposable';
import type {
  Editor as EditorOriginal,
  MarkdownFileInfo as MarkdownFileInfoOriginal,
  MarkdownView as MarkdownViewOriginal,
  Menu as MenuOriginal
} from 'obsidian';

import { CallbackDisposable } from '@mnaoumov/typescript-lib/disposable';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  EditorMenuEventHandler,
  MarkdownViewportMenuEventHandler
} from '../menu-event-registrar.ts';
import type { CommandHandlerRegistrationContext } from './command-handler.ts';
import type { CommandSwitches } from './command-switches.ts';
import type { EditorCommandHandlerConstructorParams } from './editor-command-handler.ts';

import { EditorCommandHandler } from './editor-command-handler.ts';

interface MockContext {
  readonly context: CommandHandlerRegistrationContext;
  readonly editorMenuHandlers: EditorMenuEventHandler[];
  readonly viewportMenuHandlers: MarkdownViewportMenuEventHandler[];
}

class TestEditorHandler extends EditorCommandHandler {
  public canExecuteFunction = vi.fn(() => true);
  public executeFunction = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  public shouldAddToCommandPaletteFunction = vi.fn(() => true);
  public shouldAddToEditorMenuFunction = vi.fn(() => false);
  public shouldAddToViewportMenuFunction = vi.fn((_mode: string, _source: string) => false);

  protected override canExecuteEditor(editor: EditorOriginal, context: MarkdownFileInfoOriginal): boolean {
    super.canExecuteEditor(editor, context);
    return this.canExecuteFunction();
  }

  protected override async executeEditor(_editor: EditorOriginal, _context: MarkdownFileInfoOriginal): Promise<void> {
    await this.executeFunction();
  }

  protected override shouldAddToCommandPalette(): boolean {
    super.shouldAddToCommandPalette();
    return this.shouldAddToCommandPaletteFunction();
  }

  protected override shouldAddToEditorMenu(editor: EditorOriginal, context: MarkdownFileInfoOriginal): boolean {
    super.shouldAddToEditorMenu(editor, context);
    return this.shouldAddToEditorMenuFunction();
  }

  protected override shouldAddToViewportMenu(view: MarkdownViewOriginal, mode: string, source: string): boolean {
    super.shouldAddToViewportMenu(view, mode, source);
    return this.shouldAddToViewportMenuFunction(mode, source);
  }
}

function createMockContext(): MockContext {
  const editorMenuHandlers: EditorMenuEventHandler[] = [];
  const viewportMenuHandlers: MarkdownViewportMenuEventHandler[] = [];
  return {
    context: {
      activeFileProvider: { getActiveFile: () => null },
      menuEventRegistrar: {
        registerEditorMenuEventHandler: (handler: EditorMenuEventHandler): DisposableEx => {
          editorMenuHandlers.push(handler);
          return strictProxy<DisposableEx>({});
        },
        registerFileMenuEventHandler: vi.fn(),
        registerFilesMenuEventHandler: vi.fn(),
        registerMarkdownViewportMenuEventHandler: (handler: MarkdownViewportMenuEventHandler): DisposableEx => {
          viewportMenuHandlers.push(handler);
          return strictProxy<DisposableEx>({});
        }
      },
      pluginName: 'Test Plugin'
    },
    editorMenuHandlers,
    viewportMenuHandlers
  };
}

function createMockEditor(): EditorOriginal {
  return strictProxy<EditorOriginal>({});
}

function createMockMarkdownFileInfo(): MarkdownFileInfoOriginal {
  return strictProxy<MarkdownFileInfoOriginal>({});
}

function createMockMarkdownView(): MarkdownViewOriginal {
  return strictProxy<MarkdownViewOriginal>({ editor: createMockEditor() });
}

function createParams(overrides?: Partial<EditorCommandHandlerConstructorParams>): EditorCommandHandlerConstructorParams {
  return {
    icon: 'test-icon',
    id: 'test-editor-cmd',
    name: 'Test Editor Command',
    ...overrides
  };
}

describe('EditorCommandHandler', () => {
  it('should build a command with editorCheckCallback', () => {
    const handler = new TestEditorHandler(createParams());
    const command = handler.buildCommand();

    expect(command.id).toBe('test-editor-cmd');
    expect(command.editorCheckCallback).toBeDefined();
  });

  it('should return true from editorCheckCallback when canExecuteEditor returns true (checking=true)', () => {
    const handler = new TestEditorHandler(createParams());
    const command = handler.buildCommand();

    const result = command.editorCheckCallback?.(true, createMockEditor(), createMockMarkdownFileInfo());
    expect(result).toBe(true);
    expect(handler.executeFunction).not.toHaveBeenCalled();
  });

  it('should return false when shouldAddToCommandPalette returns false', () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToCommandPaletteFunction.mockReturnValue(false);
    const command = handler.buildCommand();

    const result = command.editorCheckCallback?.(true, createMockEditor(), createMockMarkdownFileInfo());
    expect(result).toBe(false);
  });

  it('should return false when canExecuteEditor returns false', () => {
    const handler = new TestEditorHandler(createParams());
    handler.canExecuteFunction.mockReturnValue(false);
    const command = handler.buildCommand();

    const result = command.editorCheckCallback?.(false, createMockEditor(), createMockMarkdownFileInfo());
    expect(result).toBe(false);
    expect(handler.executeFunction).not.toHaveBeenCalled();
  });

  it('should call executeEditor when checking=false and canExecute returns true', () => {
    const handler = new TestEditorHandler(createParams());
    const command = handler.buildCommand();

    const result = command.editorCheckCallback?.(false, createMockEditor(), createMockMarkdownFileInfo());
    expect(result).toBe(true);
    expect(handler.executeFunction).toHaveBeenCalledOnce();
  });

  it('should register editor-menu event handler on registration', async () => {
    const handler = new TestEditorHandler(createParams());
    const { context, editorMenuHandlers } = createMockContext();

    await handler.onRegistered(context);
    expect(editorMenuHandlers).toHaveLength(1);
  });

  it('should not add menu item when shouldAddToEditorMenu returns false', async () => {
    const handler = new TestEditorHandler(createParams());
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(addItem).not.toHaveBeenCalled();
  });

  it('should add menu item when shouldAddToEditorMenu returns true', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(addItem).toHaveBeenCalledOnce();
  });

  it('should not add menu item when canExecuteEditor returns false', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    handler.canExecuteFunction.mockReturnValue(false);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(addItem).not.toHaveBeenCalled();
  });

  it('should set section submenu when shouldAddCommandToSubmenu is true', async () => {
    const handler = new TestEditorHandler(createParams({
      editorMenuSection: 'my-section',
      editorMenuSubmenuIcon: 'folder',
      shouldAddCommandToSubmenu: true
    }));
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const setSectionSubmenu = vi.fn();
    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem, setSectionSubmenu });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(setSectionSubmenu).toHaveBeenCalledWith('my-section', {
      icon: 'folder',
      title: 'my-section'
    });
  });

  describe('submenu flag precedence', () => {
    class DefaultOnHandler extends TestEditorHandler {
      protected override getDefaultShouldAddCommandToSubmenu(): boolean {
        return true;
      }
    }

    async function renderSubmenuCalls(handler: TestEditorHandler, shouldRegistrationAddCommandToSubmenu?: boolean): Promise<unknown[][]> {
      handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
      const { context, editorMenuHandlers } = createMockContext();
      await handler.onRegistered({
        ...context,
        shouldAddCommandToSubmenu: shouldRegistrationAddCommandToSubmenu
      });
      const setSectionSubmenu = vi.fn();
      const menu = strictProxy<MenuOriginal>({ addItem: vi.fn(), setSectionSubmenu });
      editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());
      return setSectionSubmenu.mock.calls;
    }

    it('should not set section submenu when the registration context forces it off', async () => {
      expect(await renderSubmenuCalls(new TestEditorHandler(createParams({ editorMenuSection: 's', shouldAddCommandToSubmenu: true })), false))
        .toHaveLength(0);
    });

    it('should set section submenu when the registration context forces it on', async () => {
      expect(await renderSubmenuCalls(new TestEditorHandler(createParams({ editorMenuSection: 's' })), true)).toHaveLength(1);
    });

    it('should use getDefaultShouldAddCommandToSubmenu when nothing set a value', async () => {
      expect(await renderSubmenuCalls(new DefaultOnHandler(createParams({ editorMenuSection: 's' })))).toHaveLength(1);
    });

    it('should let a registration that forces the flag off win over getDefaultShouldAddCommandToSubmenu', async () => {
      expect(await renderSubmenuCalls(new DefaultOnHandler(createParams({ editorMenuSection: 's' })), false)).toHaveLength(0);
    });

    it('should let the constructor value win over getDefaultShouldAddCommandToSubmenu', async () => {
      expect(await renderSubmenuCalls(new DefaultOnHandler(createParams({ editorMenuSection: 's', shouldAddCommandToSubmenu: false }))))
        .toHaveLength(0);
    });

    async function renderSubmenuCallsWithSwitches(handler: TestEditorHandler, switches: CommandSwitches, shouldRegistrationAddCommandToSubmenu?: boolean): Promise<unknown[][]> {
      handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
      const { context, editorMenuHandlers } = createMockContext();
      await handler.onRegistered({
        ...context,
        commandSwitchesProvider: () => switches,
        shouldAddCommandToSubmenu: shouldRegistrationAddCommandToSubmenu
      });
      const setSectionSubmenu = vi.fn();
      const menu = strictProxy<MenuOriginal>({ addItem: vi.fn(), setSectionSubmenu });
      editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());
      return setSectionSubmenu.mock.calls;
    }

    it('should let the command switches win over the constructor value', async () => {
      const switches: CommandSwitches = { isCommandShownInMenus: () => true, isCommandShownInPalette: () => true, onChanged: () => new CallbackDisposable({ callback: noop }), shouldAddCommandsToSubmenu: true };
      expect(await renderSubmenuCallsWithSwitches(new TestEditorHandler(createParams({ editorMenuSection: 's', shouldAddCommandToSubmenu: false })), switches))
        .toHaveLength(1);
    });

    it('should let a registration that forces the flag off win over the command switches', async () => {
      const switches: CommandSwitches = { isCommandShownInMenus: () => true, isCommandShownInPalette: () => true, onChanged: () => new CallbackDisposable({ callback: noop }), shouldAddCommandsToSubmenu: true };
      expect(await renderSubmenuCallsWithSwitches(new TestEditorHandler(createParams({ editorMenuSection: 's' })), switches, false)).toHaveLength(0);
    });
  });

  describe('command switches', () => {
    const hiddenSwitches: CommandSwitches = { isCommandShownInMenus: () => false, isCommandShownInPalette: () => true, onChanged: () => new CallbackDisposable({ callback: noop }), shouldAddCommandsToSubmenu: false };

    it('should add no editor menu item for a hidden command', async () => {
      const handler = new TestEditorHandler(createParams());
      handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
      const { context, editorMenuHandlers } = createMockContext();
      await handler.onRegistered({ ...context, commandSwitchesProvider: () => hiddenSwitches });

      const addItem = vi.fn();
      editorMenuHandlers[0]?.(strictProxy<MenuOriginal>({ addItem }), createMockEditor(), createMockMarkdownFileInfo());
      expect(addItem).not.toHaveBeenCalled();
    });

    it('should add no viewport menu item for a hidden command', async () => {
      const handler = new TestEditorHandler(createParams());
      handler.shouldAddToViewportMenuFunction.mockReturnValue(true);
      const { context, viewportMenuHandlers } = createMockContext();
      await handler.onRegistered({ ...context, commandSwitchesProvider: () => hiddenSwitches });

      const addItem = vi.fn();
      viewportMenuHandlers[0]?.(strictProxy<MenuOriginal>({ addItem }), createMockMarkdownView(), 'source', 'gutter');
      expect(addItem).not.toHaveBeenCalled();
    });

    it('should be a menu command only when a menu hook is overridden', () => {
      class PaletteOnlyHandler extends EditorCommandHandler {
        protected override executeEditor(): void {
          noop();
        }
      }

      class ViewportOnlyHandler extends PaletteOnlyHandler {
        protected override shouldAddToViewportMenu(): boolean {
          return true;
        }
      }

      expect(new PaletteOnlyHandler(createParams()).isMenuCommand()).toBe(false);
      expect(new ViewportOnlyHandler(createParams()).isMenuCommand()).toBe(true);
      expect(new TestEditorHandler(createParams()).isMenuCommand()).toBe(true);
    });
  });

  it('should use pluginName as default section', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const setSectionSubmenu = vi.fn();
    const menu = strictProxy<MenuOriginal>({ setSectionSubmenu });
    const addItem = vi.fn((callback: (item: unknown) => void) => {
      const item = {
        onClick: vi.fn().mockReturnThis(),
        setIcon: vi.fn().mockReturnThis(),
        setSection: vi.fn().mockReturnThis(),
        setTitle: vi.fn().mockReturnThis()
      };
      callback(item);
      expect(item.setSection).toHaveBeenCalledWith('Test Plugin');
      return menu;
    });
    Object.assign(menu, { addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());
  });

  it('should use default submenu icon as empty string when not provided', async () => {
    const handler = new TestEditorHandler(createParams({
      shouldAddCommandToSubmenu: true
    }));
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const setSectionSubmenu = vi.fn();
    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem, setSectionSubmenu });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(setSectionSubmenu).toHaveBeenCalledWith('Test Plugin', {
      icon: '',
      title: 'Test Plugin'
    });
  });

  it('should execute via menu item onClick callback', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const menu = strictProxy<MenuOriginal>({});
    const addItem = vi.fn((callback: (item: unknown) => void) => {
      const item = {
        onClick: vi.fn((clickCallback: () => void) => {
          clickCallback();
          return item;
        }),
        setIcon: vi.fn().mockReturnThis(),
        setSection: vi.fn().mockReturnThis(),
        setTitle: vi.fn().mockReturnThis()
      };
      callback(item);
      return menu;
    });
    Object.assign(menu, { addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(handler.executeFunction).toHaveBeenCalledOnce();
  });

  it('should use default canExecuteEditor returning true', () => {
    class DefaultEditorHandler extends EditorCommandHandler {
      public executeFunction = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

      protected override async executeEditor(_editor: EditorOriginal, _context: MarkdownFileInfoOriginal): Promise<void> {
        await this.executeFunction();
      }
    }

    const handler = new DefaultEditorHandler(createParams());
    const command = handler.buildCommand();

    const result = command.editorCheckCallback?.(true, createMockEditor(), createMockMarkdownFileInfo());
    expect(result).toBe(true);
  });

  it('should use default shouldAddToEditorMenu returning false', async () => {
    class DefaultMenuHandler extends EditorCommandHandler {
      protected override async executeEditor(): Promise<void> {
        await noopAsync();
      }
    }

    const handler = new DefaultMenuHandler(createParams());
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());

    expect(addItem).not.toHaveBeenCalled();
  });

  it('should use default shouldAddToCommandPalette returning true', () => {
    class DefaultPaletteHandler extends EditorCommandHandler {
      protected override async executeEditor(): Promise<void> {
        await noopAsync();
      }
    }

    const handler = new DefaultPaletteHandler(createParams());
    const command = handler.buildCommand();

    expect(command.editorCheckCallback?.(true, createMockEditor(), createMockMarkdownFileInfo())).toBe(true);
  });

  it('should use editorMenuItemName when provided', async () => {
    const handler = new TestEditorHandler(createParams({
      editorMenuItemName: 'Custom Item'
    }));
    handler.shouldAddToEditorMenuFunction.mockReturnValue(true);
    const { context, editorMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const menu = strictProxy<MenuOriginal>({});
    const addItem = vi.fn((callback: (item: unknown) => void) => {
      const item = {
        onClick: vi.fn().mockReturnThis(),
        setIcon: vi.fn().mockReturnThis(),
        setSection: vi.fn().mockReturnThis(),
        setTitle: vi.fn().mockReturnThis()
      };
      callback(item);
      expect(item.setTitle).toHaveBeenCalledWith('Custom Item');
      return menu;
    });
    Object.assign(menu, { addItem });
    editorMenuHandlers[0]?.(menu, createMockEditor(), createMockMarkdownFileInfo());
  });

  it('should register markdown-viewport-menu event handler on registration', async () => {
    const handler = new TestEditorHandler(createParams());
    const { context, viewportMenuHandlers } = createMockContext();

    await handler.onRegistered(context);
    expect(viewportMenuHandlers).toHaveLength(1);
  });

  it('should not add viewport menu item when shouldAddToViewportMenu returns false', async () => {
    const handler = new TestEditorHandler(createParams());
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(addItem).not.toHaveBeenCalled();
  });

  it('should add viewport menu item when shouldAddToViewportMenu returns true', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToViewportMenuFunction.mockReturnValue(true);
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(addItem).toHaveBeenCalledOnce();
  });

  it('should pass the view mode and source through to shouldAddToViewportMenu', async () => {
    const handler = new TestEditorHandler(createParams());
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const view = createMockMarkdownView();
    viewportMenuHandlers[0]?.(strictProxy<MenuOriginal>({ addItem: vi.fn() }), view, 'preview', 'gutter');

    expect(handler.shouldAddToViewportMenuFunction).toHaveBeenCalledWith('preview', 'gutter');
  });

  it('should not add viewport menu item when canExecuteEditor returns false', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToViewportMenuFunction.mockReturnValue(true);
    handler.canExecuteFunction.mockReturnValue(false);
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(addItem).not.toHaveBeenCalled();
  });

  it('should set the viewport menu section submenu when shouldAddCommandToSubmenu is true', async () => {
    const handler = new TestEditorHandler(createParams({
      editorMenuSection: 'my-section',
      editorMenuSubmenuIcon: 'folder',
      shouldAddCommandToSubmenu: true
    }));
    handler.shouldAddToViewportMenuFunction.mockReturnValue(true);
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const setSectionSubmenu = vi.fn();
    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem, setSectionSubmenu });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(setSectionSubmenu).toHaveBeenCalledWith('my-section', {
      icon: 'folder',
      title: 'my-section'
    });
  });

  it('should execute via the viewport menu item onClick callback', async () => {
    const handler = new TestEditorHandler(createParams());
    handler.shouldAddToViewportMenuFunction.mockReturnValue(true);
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const menu = strictProxy<MenuOriginal>({});
    const addItem = vi.fn((callback: (item: unknown) => void) => {
      const item = {
        onClick: vi.fn((clickCallback: () => void) => {
          clickCallback();
          return item;
        }),
        setIcon: vi.fn().mockReturnThis(),
        setSection: vi.fn().mockReturnThis(),
        setTitle: vi.fn().mockReturnThis()
      };
      callback(item);
      return menu;
    });
    Object.assign(menu, { addItem });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(handler.executeFunction).toHaveBeenCalledOnce();
  });

  it('should use default shouldAddToViewportMenu returning false', async () => {
    class DefaultViewportMenuHandler extends EditorCommandHandler {
      protected override async executeEditor(): Promise<void> {
        await noopAsync();
      }
    }

    const handler = new DefaultViewportMenuHandler(createParams());
    const { context, viewportMenuHandlers } = createMockContext();
    await handler.onRegistered(context);

    const addItem = vi.fn();
    const menu = strictProxy<MenuOriginal>({ addItem });
    viewportMenuHandlers[0]?.(menu, createMockMarkdownView(), 'source', '');

    expect(addItem).not.toHaveBeenCalled();
  });
});
