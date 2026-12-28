// @vitest-environment jsdom

import type {
  App as AppOriginal,
  DataAdapter
} from 'obsidian';

import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import { join } from 'node:path';
import { FileSystemAdapter } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  DEMO_VAULT_REMOVAL_REGISTERED_PROPERTY_NAME,
  isExtractedDemoVaultPath,
  removeDemoVaultFromVaultListOnWindowClose,
  VaultRemovalRegistrationResult
} from './desktop-demo-vault-list-cleanup.ts';
import { getExtractedDemoVaultsRootPath } from './desktop-demo-vault-opener.ts';

const EXTRACTED_ROOT = join('base', 'tmp', 'obsidian-demo-vaults', 'extracted');

// The main-process `BrowserWindow`: only `once`, which the script uses, and a way to fire `closed`.
interface FakeBrowserWindow {
  readonly closedListeners: Listener[];
  readonly emitClosed: () => void;
  readonly once: (eventName: string, listener: Listener) => void;
}

type Listener = (...arguments_: unknown[]) => void;

interface MainProcess {
  readonly browserWindow: FakeBrowserWindow;
  readonly vaultRemoveHandler: ReturnType<typeof vi.fn<Listener>>;
}

let mainProcess: MainProcess;

function createApp(adapter: DataAdapter): AppOriginal {
  return strictProxy<AppOriginal>({ vault: strictProxy<AppOriginal['vault']>({ adapter }) });
}

function createBrowserWindow(): FakeBrowserWindow {
  const closedListeners: Listener[] = [];
  return {
    closedListeners,
    emitClosed(): void {
      for (const listener of closedListeners.splice(0)) {
        listener();
      }
    },
    once(eventName: string, listener: Listener): void {
      expect(eventName).toBe('closed');
      closedListeners.push(listener);
    }
  };
}

// Stands in for Obsidian's main process: the script is evaluated with a `process` whose `electron` module hands back
// an `ipcMain` holding Obsidian's own `vault-remove` handler, or none.
function stubMainProcess(hasVaultRemoveHandler = true): MainProcess {
  const browserWindow = createBrowserWindow();
  const vaultRemoveHandler = vi.fn<Listener>();
  const ipcMain = {
    listeners: (channel: string): Listener[] => channel === 'vault-remove' && hasVaultRemoveHandler ? [vaultRemoveHandler] : []
  };
  const fakeProcess = { mainModule: { require: (): unknown => ({ ipcMain }) } };
  const mainProcessVm = {
    runInThisContext: (code: string): unknown => {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- evaluates the main-process script as `vm.runInThisContext` would, against a stand-in `process`.
      const evaluate = new Function('process', `return ${code};`) as (process: unknown) => unknown;
      return evaluate(fakeProcess);
    }
  };
  vi.stubGlobal('electron', {
    remote: {
      getCurrentWindow: (): FakeBrowserWindow => browserWindow,
      require: (moduleName: string): unknown => {
        expect(moduleName).toBe('node:vm');
        return mainProcessVm;
      }
    }
  });
  return { browserWindow, vaultRemoveHandler };
}

beforeEach(() => {
  mainProcess = stubMainProcess();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isExtractedDemoVaultPath', () => {
  it('should accept a vault inside the extracted root', () => {
    expect(isExtractedDemoVaultPath(join(EXTRACTED_ROOT, 'my-plugin-1.0.0-abc', 'my-plugin-demo-vault-1.0.0'), EXTRACTED_ROOT)).toBe(true);
  });

  it('should reject the extracted root itself', () => {
    expect(isExtractedDemoVaultPath(EXTRACTED_ROOT, EXTRACTED_ROOT)).toBe(false);
  });

  it('should reject a vault outside the extracted root', () => {
    expect(isExtractedDemoVaultPath(join('base', 'vaults', 'my-vault'), EXTRACTED_ROOT)).toBe(false);
  });

  it('should reject a sibling whose name only starts like the root', () => {
    expect(isExtractedDemoVaultPath(join(`${EXTRACTED_ROOT}-other`, 'vault'), EXTRACTED_ROOT)).toBe(false);
  });

  it('should reject a path that climbs out of the root', () => {
    expect(isExtractedDemoVaultPath(join(EXTRACTED_ROOT, '..', 'archives', 'vault'), EXTRACTED_ROOT)).toBe(false);
  });

  it('should use the folder the opener extracts into by default', () => {
    expect(isExtractedDemoVaultPath(join(getExtractedDemoVaultsRootPath(), 'x', 'vault'))).toBe(true);
  });
});

describe('removeDemoVaultFromVaultListOnWindowClose', () => {
  const extractedVaultPath = join(getExtractedDemoVaultsRootPath(), 'my-plugin-1.0.0-abc', 'my-plugin-demo-vault-1.0.0');

  it('should remove the vault from the vault list once its window closes', () => {
    const result = removeDemoVaultFromVaultListOnWindowClose({ app: createApp(FileSystemAdapter.create__(extractedVaultPath)) });
    expect(result).toBe(VaultRemovalRegistrationResult.Registered);
    expect(mainProcess.vaultRemoveHandler).not.toHaveBeenCalled();
    mainProcess.browserWindow.emitClosed();
    expect(mainProcess.vaultRemoveHandler).toHaveBeenCalledExactlyOnceWith({}, extractedVaultPath);
  });

  it('should mark the window in the main process', () => {
    removeDemoVaultFromVaultListOnWindowClose({ app: createApp(FileSystemAdapter.create__(extractedVaultPath)) });
    expect(Reflect.get(mainProcess.browserWindow, DEMO_VAULT_REMOVAL_REGISTERED_PROPERTY_NAME)).toBe(true);
  });

  it('should register only one listener per window across renderer reloads', () => {
    const app = createApp(FileSystemAdapter.create__(extractedVaultPath));
    removeDemoVaultFromVaultListOnWindowClose({ app });
    const result = removeDemoVaultFromVaultListOnWindowClose({ app });
    expect(result).toBe(VaultRemovalRegistrationResult.AlreadyRegistered);
    expect(mainProcess.browserWindow.closedListeners).toHaveLength(1);
    mainProcess.browserWindow.emitClosed();
    expect(mainProcess.vaultRemoveHandler).toHaveBeenCalledTimes(1);
  });

  it('should leave a vault outside the extracted root alone', () => {
    const result = removeDemoVaultFromVaultListOnWindowClose({ app: createApp(FileSystemAdapter.create__(join('base', 'vaults', 'kept'))) });
    expect(result).toBe(VaultRemovalRegistrationResult.NotExtractedDemoVault);
    expect(mainProcess.browserWindow.closedListeners).toHaveLength(0);
  });

  it('should leave a vault with no file system adapter alone', () => {
    const result = removeDemoVaultFromVaultListOnWindowClose({ app: createApp(strictProxy<DataAdapter>({})) });
    expect(result).toBe(VaultRemovalRegistrationResult.NotExtractedDemoVault);
    expect(mainProcess.browserWindow.closedListeners).toHaveLength(0);
  });

  it('should not throw when Obsidian has no vault-remove handler', () => {
    vi.unstubAllGlobals();
    mainProcess = stubMainProcess(false);
    removeDemoVaultFromVaultListOnWindowClose({ app: createApp(FileSystemAdapter.create__(extractedVaultPath)) });
    expect(() => {
      mainProcess.browserWindow.emitClosed();
    }).not.toThrow();
    expect(mainProcess.vaultRemoveHandler).not.toHaveBeenCalled();
  });
});
