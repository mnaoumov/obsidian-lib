/**
 * @file
 *
 * Completes `[[` links and `#` tags at the caret of any `<input>` or `<textarea>`, the way the editor does.
 */

import type {
  App,
  SearchMatches,
  SearchResult,
  TFile
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  AbstractInputSuggest,
  getAllTags,
  prepareFuzzySearch,
  renderMatches,
  sortSearchResults
} from 'obsidian';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- We need to import `TagListComponent` to use it in the tsdocs.
import type { TagListComponent } from './setting-components/tag-list-component.ts';

import { CssClass } from './css-class.ts';
import { addPluginCssClasses } from './plugin/plugin-context.ts';

/**
 * What a completion trigger completes.
 */
export enum LinkAndTagCompletionKind {
  /**
   * A `[[` wikilink to a vault file.
   */
  Link = 'link',

  /**
   * A `#` tag.
   */
  Tag = 'tag'
}

/**
 * A completion trigger found before the caret.
 */
export interface LinkAndTagCompletionTrigger {
  /**
   * The offset of the caret, where the query ends.
   */
  readonly end: number;

  /**
   * What the trigger completes.
   */
  readonly kind: LinkAndTagCompletionKind;

  /**
   * The text typed after the trigger characters.
   */
  readonly query: string;

  /**
   * The offset of the trigger characters: the first `[` of `[[`, or the `#`.
   */
  readonly start: number;
}

/**
 * Parameters of {@link LinkAndTagInputSuggest}.
 */
export interface LinkAndTagInputSuggestConstructorParams {
  /**
   * The Obsidian app instance.
   */
  readonly app: App;

  /**
   * The element to complete in.
   */
  readonly inputEl: HTMLInputElement | HTMLTextAreaElement;

  /**
   * Whether `[[` completes links. Defaults to `true`.
   */
  readonly shouldSuggestLinks?: boolean;

  /**
   * Whether `#` completes tags. Defaults to `true`.
   */
  readonly shouldSuggestTags?: boolean;

  /**
   * The path that inserted links are relative to. Defaults to the vault root.
   */
  readonly sourcePath?: string;
}

/**
 * A suggestion of {@link LinkAndTagInputSuggest}.
 */
export type LinkAndTagSuggestion = LinkSuggestion | TagSuggestion;

/**
 * A suggested link.
 */
export interface LinkSuggestion {
  /**
   * The file the link points to.
   */
  readonly file: TFile;

  /**
   * The kind of the suggestion.
   */
  readonly kind: LinkAndTagCompletionKind.Link;

  /**
   * The link text inserted between `[[` and `]]`.
   */
  readonly linktext: string;

  /**
   * The characters of {@link LinkSuggestion.linktext} the query matched, highlighted in the title when the suggestion
   * renders. Omitted when the link text did not match.
   */
  readonly linktextMatches?: SearchMatches;

  /**
   * The characters of the file path the query matched, when the link text did not match, highlighted in the note line
   * when the suggestion renders.
   */
  readonly pathMatches?: SearchMatches;
}

/**
 * A suggested tag.
 */
export interface TagSuggestion {
  /**
   * How many tag occurrences the vault holds.
   */
  readonly count: number;

  /**
   * The kind of the suggestion.
   */
  readonly kind: LinkAndTagCompletionKind.Tag;

  /**
   * The characters of {@link TagSuggestion.tag} the query matched, highlighted when the suggestion renders. Nothing is
   * highlighted when omitted.
   */
  readonly matches?: SearchMatches;

  /**
   * The tag, without its `#`.
   */
  readonly tag: string;
}

interface SuggestionSearchResult<T> {
  readonly match: SearchResult;
  readonly suggestion: T;
}

const LINK_OPEN = '[[';
const LINK_CLOSE = ']]';
const TAG_PREFIX = '#';
const TAG_BEFORE_CARET_REG_EXP = /(?:^|\s)#[\p{L}\p{N}_/-]*$/u;

/**
 * Parameters for {@link getVaultLinkSuggestions}.
 */
export interface GetVaultLinkSuggestionsParams {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * The link path typed so far.
   */
  readonly query: string;

  /**
   * The path the link text is made relative to.
   *
   * @default `''`
   */
  readonly sourcePath?: string;
}

/**
 * Parameters for {@link getVaultTagSuggestions}.
 */
export interface GetVaultTagSuggestionsParams {
  /**
   * The Obsidian app.
   */
  readonly app: App;

  /**
   * The text typed, without the `#`.
   */
  readonly query: string;
}

/**
 * Completes `[[` links and `#` tags inside any `<input>` or `<textarea>`.
 *
 * Obsidian's {@link AbstractInputSuggest} treats the whole value as the query and replaces it on selection. This one
 * reads the trigger before the caret and replaces only that, so it works inside free text such as a template or a
 * description setting, and it accepts a `<textarea>` too.
 *
 * ```ts
 * new Setting(containerEl).addTextArea((textArea) => {
 *   new LinkAndTagInputSuggest({ app: this.app, inputEl: textArea.inputEl });
 * });
 * ```
 */
export class LinkAndTagInputSuggest extends AbstractInputSuggest<LinkAndTagSuggestion> {
  /**
   * The element the suggest completes in.
   */
  protected readonly inputEl: HTMLInputElement | HTMLTextAreaElement;

  /**
   * Whether `[[` completes links.
   */
  protected readonly shouldSuggestLinks: boolean;

  /**
   * Whether `#` completes tags.
   */
  protected readonly shouldSuggestTags: boolean;

  /**
   * The path that inserted links are relative to.
   */
  protected readonly sourcePath: string;

  /**
   * Creates the suggest and attaches it to the element.
   *
   * @param params - The parameters.
   */
  public constructor(params: LinkAndTagInputSuggestConstructorParams) {
    // Obsidian's suggest reads the value only through `getValue` and `setValue`, both overridden here, so a textarea works too.
    super(params.app, castTo<HTMLInputElement>(params.inputEl));
    this.inputEl = params.inputEl;
    this.shouldSuggestLinks = params.shouldSuggestLinks ?? true;
    this.shouldSuggestTags = params.shouldSuggestTags ?? true;
    this.sourcePath = params.sourcePath ?? '';
  }

  /**
   * Gets the value of the element.
   *
   * @returns The value.
   */
  public override getValue(): string {
    return this.inputEl.value;
  }

  /**
   * Renders a suggestion.
   *
   * @param suggestion - The suggestion.
   * @param el - The element to render into.
   */
  public renderSuggestion(suggestion: LinkAndTagSuggestion, el: HTMLElement): void {
    if (suggestion.kind === LinkAndTagCompletionKind.Link) {
      renderLinkSuggestion(suggestion, el);
      return;
    }

    renderTagSuggestion(suggestion, el);
  }

  /**
   * Inserts the suggestion in place of the trigger, moves the caret after it and dispatches an `input` event, so a
   * component listening on the element sees the change.
   *
   * @param suggestion - The suggestion.
   * @param $event - The event that selected it.
   */
  public override selectSuggestion(suggestion: LinkAndTagSuggestion, $event: KeyboardEvent | MouseEvent): void {
    const trigger = this.getTrigger();
    if (trigger) {
      const value = this.getValue();
      let after = value.slice(trigger.end);
      let insertion: string;
      if (suggestion.kind === LinkAndTagCompletionKind.Link) {
        insertion = `${LINK_OPEN}${suggestion.linktext}${LINK_CLOSE}`;
        if (after.startsWith(LINK_CLOSE)) {
          after = after.slice(LINK_CLOSE.length);
        }
      } else {
        insertion = `${TAG_PREFIX}${suggestion.tag} `;
      }

      this.setValue(value.slice(0, trigger.start) + insertion + after);
      const caret = trigger.start + insertion.length;
      this.inputEl.setSelectionRange(caret, caret);
      this.inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    super.selectSuggestion(suggestion, $event);
    this.close();
  }

  /**
   * Sets the value of the element.
   *
   * @param value - The value.
   */
  public override setValue(value: string): void {
    this.inputEl.value = value;
  }

  /**
   * Gets the link suggestions for a query.
   *
   * @param query - The text typed after `[[`.
   * @returns The suggestions, best match first.
   */
  protected getLinkSuggestions(query: string): LinkSuggestion[] {
    return getVaultLinkSuggestions({ app: this.app, query, sourcePath: this.sourcePath });
  }

  /**
   * Gets the suggestions for the trigger before the caret. The query Obsidian passes is the whole value, so it is
   * ignored.
   *
   * @returns The suggestions.
   */
  protected override getSuggestions(): LinkAndTagSuggestion[] {
    const trigger = this.getTrigger();
    if (trigger?.kind === LinkAndTagCompletionKind.Link) {
      return this.getLinkSuggestions(trigger.query);
    }
    return trigger?.kind === LinkAndTagCompletionKind.Tag ? this.getTagSuggestions(trigger.query) : [];
  }

  /**
   * Gets the tag suggestions for a query, from the tags of every note.
   *
   * @param query - The text typed after `#`.
   * @returns The suggestions, best match first, then the most used.
   */
  protected getTagSuggestions(query: string): TagSuggestion[] {
    return getVaultTagSuggestions({ app: this.app, query });
  }

  /**
   * Gets the enabled trigger before the caret.
   *
   * @returns The trigger, or `null`.
   */
  protected getTrigger(): LinkAndTagCompletionTrigger | null {
    const value = this.getValue();
    const trigger = getLinkAndTagCompletionTrigger(value, this.inputEl.selectionStart ?? value.length);
    if (trigger?.kind === LinkAndTagCompletionKind.Link && !this.shouldSuggestLinks) {
      return null;
    }
    return trigger?.kind === LinkAndTagCompletionKind.Tag && !this.shouldSuggestTags ? null : trigger;
  }
}

/**
 * Finds the `[[` link or `#` tag being typed before the caret.
 *
 * A link trigger is an unclosed `[[` on the caret's line with no `|` after it, so an alias being typed is left alone. A
 * tag trigger is a `#` at the start of the text or after whitespace, followed only by tag characters.
 *
 * @param text - The text of the element.
 * @param caret - The offset of the caret.
 * @returns The trigger, or `null` when the caret is not in one.
 */
export function getLinkAndTagCompletionTrigger(text: string, caret: number): LinkAndTagCompletionTrigger | null {
  const beforeCaret = text.slice(0, caret);
  const linkStart = beforeCaret.lastIndexOf(LINK_OPEN);
  if (linkStart !== -1) {
    const query = beforeCaret.slice(linkStart + LINK_OPEN.length);
    if (!query.includes(LINK_CLOSE) && !query.includes('\n') && !query.includes('|')) {
      return { end: caret, kind: LinkAndTagCompletionKind.Link, query, start: linkStart };
    }
  }

  if (TAG_BEFORE_CARET_REG_EXP.test(beforeCaret)) {
    // The query holds no #, so the last one is the trigger.
    const start = beforeCaret.lastIndexOf(TAG_PREFIX);
    return { end: caret, kind: LinkAndTagCompletionKind.Tag, query: beforeCaret.slice(start + TAG_PREFIX.length), start };
  }

  return null;
}

/**
 * Gets the vault files matching a query, as {@link LinkAndTagInputSuggest} suggests them after `[[`: by the link text
 * relative to the source path first, and by the full path when the link text does not match.
 *
 * @param params - The parameters.
 * @returns The suggestions, best match first.
 */
export function getVaultLinkSuggestions(params: GetVaultLinkSuggestionsParams): LinkSuggestion[] {
  const { app, query } = params;
  const sourcePath = params.sourcePath ?? '';
  const fuzzySearch = prepareFuzzySearch(query);
  const results: SuggestionSearchResult<LinkSuggestion>[] = [];
  for (const file of app.vault.getFiles()) {
    const linktext = app.metadataCache.fileToLinktext(file, sourcePath, true);
    const linktextMatch = fuzzySearch(linktext);
    if (linktextMatch) {
      results.push({
        match: linktextMatch,
        suggestion: { file, kind: LinkAndTagCompletionKind.Link, linktext, linktextMatches: linktextMatch.matches }
      });
      continue;
    }
    const pathMatch = fuzzySearch(file.path);
    if (pathMatch) {
      results.push({ match: pathMatch, suggestion: { file, kind: LinkAndTagCompletionKind.Link, linktext, pathMatches: pathMatch.matches } });
    }
  }
  sortSearchResults(results);
  return results.map((result) => result.suggestion);
}

/**
 * Gets the tags of every note matching a query, as {@link LinkAndTagInputSuggest} and {@link TagListComponent}
 * suggest them.
 *
 * @param params - The parameters.
 * @returns The suggestions, best match first, then the most used.
 */
export function getVaultTagSuggestions(params: GetVaultTagSuggestionsParams): TagSuggestion[] {
  const { app, query } = params;
  const counts = new Map<string, number>();
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file);
    for (const tag of (cache ? getAllTags(cache) : null) ?? []) {
      const name = tag.slice(TAG_PREFIX.length);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }

  const fuzzySearch = prepareFuzzySearch(query);
  const results: SuggestionSearchResult<TagSuggestion>[] = [];
  const sortedCounts = [...counts].sort(([tag1, count1], [tag2, count2]) => count2 - count1 || tag1.localeCompare(tag2));
  for (const [tag, count] of sortedCounts) {
    const match = fuzzySearch(tag);
    if (match) {
      results.push({ match, suggestion: { count, kind: LinkAndTagCompletionKind.Tag, matches: match.matches, tag } });
    }
  }
  sortSearchResults(results);
  return results.map((result) => result.suggestion);
}

/**
 * Renders a link suggestion the way {@link LinkAndTagInputSuggest} shows it: the link text with the matched characters
 * highlighted, and the file path below it when it differs.
 *
 * @param suggestion - The link suggestion.
 * @param el - The suggestion element to render into.
 */
export function renderLinkSuggestion(suggestion: LinkSuggestion, el: HTMLElement): void {
  renderMatches(el.createDiv('suggestion-title'), suggestion.linktext, suggestion.linktextMatches ?? null);
  if (suggestion.linktext !== suggestion.file.path) {
    renderMatches(el.createDiv('suggestion-note'), suggestion.file.path, suggestion.pathMatches ?? null);
  }
}

/**
 * Renders a tag suggestion the way {@link LinkAndTagInputSuggest} and {@link TagListComponent} show it: the tag with
 * its `#` and the matched characters highlighted, and its note count beside it.
 *
 * @param suggestion - The tag suggestion.
 * @param el - The suggestion element to render into.
 */
export function renderTagSuggestion(suggestion: TagSuggestion, el: HTMLElement): void {
  el.addClass('mod-complex');
  addPluginCssClasses(el, CssClass.TagSuggestion);
  // `renderMatches` adds the offset to every range, which shifts the tag's matches past the `#`.
  // `.mod-complex` lays `.suggestion-content` out as a flex column, so bare text and highlight spans in it would each take a line.
  renderMatches(el.createDiv('suggestion-content').createDiv('suggestion-title'), `${TAG_PREFIX}${suggestion.tag}`, suggestion.matches ?? null, TAG_PREFIX.length);
  el.createDiv({ cls: 'suggestion-aux', text: String(suggestion.count) });
}
