import {
  describe,
  expect,
  it
} from 'vitest';

import { getNoteSettingsKey } from './note-settings-key.ts';

describe('getNoteSettingsKey', () => {
  it.each([
    ['Vault Caretaker', 'vaultCaretaker'],
    ['CodeScript Toolkit', 'codeScriptToolkit'],
    ['Nested Properties', 'nestedProperties'],
    ['Readable Values', 'readableValues'],
    ['Advanced Rename and Delete Handler', 'advancedRenameAndDeleteHandler'],
    ['Explorer Multi-Select', 'explorerMultiSelect'],
    ['Embed HTML', 'embedHtml'],
    ['HTML Tools', 'htmlTools'],
    ['PDFTools', 'pdfTools'],
    ['Base64 Images', 'base64Images'],
    ['  Dataview\'s   Helper! ', 'dataviewsHelper'],
    ['Élan Café', 'élanCafé'],
    ['Élan'.normalize('NFD'), 'élan'],
    ['双链 助手', '双链助手'],
    ['!!!', ''],
    ['', '']
  ])('should turn %j into %j', (pluginName, expectedKey) => {
    expect(getNoteSettingsKey(pluginName)).toBe(expectedKey);
  });
});
