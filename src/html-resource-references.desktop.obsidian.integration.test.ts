/**
 * @file
 * Checks `resolveHtmlResourceSrc` against the reading view's own resolution in a real Obsidian.
 *
 * Desktop only, because Obsidian registers `App.fixFileLinks`, the post-processor that resolves an HTML resource
 * `src`, on desktop only. Each tag is rendered through `MarkdownRenderer.render`, and the `src` the reading view
 * leaves on the element is compared with what the helpers answer for the same tag.
 */

/// <reference types="obsidian-integration-testing/vitest/typings" />

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

interface CaseResult {
  readonly isConsistent: boolean;
  readonly resolved: null | string;
  readonly tag: string;
}

describe('resolveHtmlResourceSrc', () => {
  it('resolves every src the way the reading view does', async () => {
    const results = await evalInObsidian({
      async callback({ app, lib: { getHtmlResourceSrc, resolveHtmlResourceSrc }, obsidianModule: { Component, MarkdownRenderer } }): Promise<CaseResult[]> {
        const root = 'html-resource-t7811';
        const sourcePath = `${root}/sub/note.md`;
        const filePaths = [
          `${root}/top.png`,
          `${root}/sub/a.png`,
          `${root}/sub/my image.png`,
          `${root}/sub/кот.png`,
          `${root}/sub/%D0%BA.png`,
          `${root}/sub/a&b.png`,
          `${root}/sub/б.png`,
          `${root}/sub/a.mp3`,
          `${root}/sub/v.mp4`,
          `${root}/sub/v.webm`,
          `${root}/deep/t7811-bare-name.png`
        ];
        const cases = [
          { html: '<img src="./a.png">', tag: '<img src="./a.png">' },
          { html: '<img src="../top.png">', tag: '<img src="../top.png">' },
          { html: `<img src="${root}/top.png">`, tag: `<img src="${root}/top.png">` },
          { html: '<img src="t7811-bare-name.png">', tag: '<img src="t7811-bare-name.png">' },
          { html: '<img src="./my%20image.png">', tag: '<img src="./my%20image.png">' },
          { html: '<img src="./%D0%BA%D0%BE%D1%82.png">', tag: '<img src="./%D0%BA%D0%BE%D1%82.png">' },
          { html: '<img src="./%25D0%25BA.png">', tag: '<img src="./%25D0%25BA.png">' },
          { html: '<img src="./%25D0%25B1.png">', tag: '<img src="./%25D0%25B1.png">' },
          { html: '<img src="./a&amp;b.png">', tag: '<img src="./a&amp;b.png">' },
          { html: '<img src="./missing.png">', tag: '<img src="./missing.png">' },
          { html: '<img src="https://example.com/x.png">', tag: '<img src="https://example.com/x.png">' },
          { html: '<img src="data:image/png;base64,iVBORw0KGgo=">', tag: '<img src="data:image/png;base64,iVBORw0KGgo=">' },
          { html: '<audio src="./a.mp3"></audio>', tag: '<audio src="./a.mp3">' },
          { html: '<video src="./v.mp4"></video>', tag: '<video src="./v.mp4">' },
          { html: '<video><source src="./v.webm"></video>', tag: '<source src="./v.webm">' }
        ];

        await app.vault.createFolder(`${root}/sub`);
        await app.vault.createFolder(`${root}/deep`);
        for (const path of filePaths) {
          await app.vault.createBinary(path, new ArrayBuffer(0));
        }
        const component = new Component();
        component.load();
        try {
          const markdown = cases.map((testCase, index) => `<div data-t7811-case="${String(index)}">${testCase.html}</div>`).join('\n\n');
          const el = createDiv();
          await MarkdownRenderer.render(app, markdown, el, sourcePath, component);
          const renderedSrcByCase = new Map<string, null | string>();
          for (const caseEl of el.findAll('div[data-t7811-case]')) {
            renderedSrcByCase.set(caseEl.dataset['t7811Case'] ?? '', caseEl.querySelector('[src]')?.getAttribute('src') ?? null);
          }
          return cases.map((testCase, index): CaseResult => {
            const src = getHtmlResourceSrc(testCase.tag) ?? '';
            const resolution = resolveHtmlResourceSrc({ app, sourcePath, src });
            const renderedSrc = renderedSrcByCase.get(String(index)) ?? null;
            if (!resolution.isVaultReference) {
              return { isConsistent: renderedSrc === src, resolved: 'external', tag: testCase.tag };
            }
            const { file } = resolution;
            return {
              isConsistent: renderedSrc === (file ? app.vault.getResourcePath(file) : src),
              resolved: file?.path ?? null,
              tag: testCase.tag
            };
          });
        } finally {
          component.unload();
          const folder = app.vault.getFolderByPath(root);
          if (folder) {
            await app.vault.delete(folder, true);
          }
        }
      }
    });

    expect(results.filter((result) => !result.isConsistent)).toEqual([]);
    expect(results.map((result) => [result.tag, result.resolved])).toEqual([
      ['<img src="./a.png">', 'html-resource-t7811/sub/a.png'],
      ['<img src="../top.png">', 'html-resource-t7811/top.png'],
      ['<img src="html-resource-t7811/top.png">', 'html-resource-t7811/top.png'],
      ['<img src="t7811-bare-name.png">', 'html-resource-t7811/deep/t7811-bare-name.png'],
      ['<img src="./my%20image.png">', 'html-resource-t7811/sub/my image.png'],
      ['<img src="./%D0%BA%D0%BE%D1%82.png">', 'html-resource-t7811/sub/кот.png'],
      ['<img src="./%25D0%25BA.png">', 'html-resource-t7811/sub/%D0%BA.png'],
      ['<img src="./%25D0%25B1.png">', null],
      ['<img src="./a&amp;b.png">', 'html-resource-t7811/sub/a&b.png'],
      ['<img src="./missing.png">', null],
      ['<img src="https://example.com/x.png">', 'external'],
      ['<img src="data:image/png;base64,iVBORw0KGgo=">', 'external'],
      ['<audio src="./a.mp3">', 'html-resource-t7811/sub/a.mp3'],
      ['<video src="./v.mp4">', 'html-resource-t7811/sub/v.mp4'],
      ['<source src="./v.webm">', 'html-resource-t7811/sub/v.webm']
    ]);
  });
});
