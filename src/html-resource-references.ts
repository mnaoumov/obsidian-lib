/**
 * @file
 *
 * Reads and resolves the `src` of an HTML resource tag in a note (`<img>`, `<audio>`, `<video>`, `<source>`) the way
 * Obsidian's reading view does.
 *
 * Read from Obsidian `1.15.1`: `App.fixFileLinks(el, sourcePath)`, registered as a Markdown post-processor on desktop
 * only, walks `img, audio, video, source, iframe`. For an `IMG`, `AUDIO`, `VIDEO` or `SOURCE` whose non-empty `src`
 * is a vault reference ({@link isVaultResourceSrc}), it calls
 * `metadataCache.getFirstLinkpathDest(normalize(decodeURI(src)), sourcePath)` ({@link getHtmlResourceLinkpath}) and
 * points the element at the found file's resource path. An `iframe` is never resolved. A double-percent-encoded
 * `src` decodes only once: `%25D0%25BA.png` matches a file literally named `%D0%BA.png` and never `к.png`, so a
 * reference meant for `к.png` is broken in the reading view too.
 */

import type {
  App,
  TFile
} from 'obsidian';

const RESOURCE_TAG_NAMES: ReadonlySet<string> = new Set(['audio', 'img', 'source', 'video']);

// Written as a code point and composed at runtime, so the source holds no invisible character.
const NO_BREAK_SPACE_CODE_POINT = 0xA0;
const NO_BREAK_SPACE = String.fromCodePoint(NO_BREAK_SPACE_CODE_POINT);

/**
 * The answer of {@link resolveHtmlResourceSrc} for a `src` the reading view leaves alone: an empty one, or one that is
 * not a vault reference (`https:`, `data:`, `app:` and so on).
 */
export interface ExternalHtmlResourceSrcResolution {
  /**
   * Always `false`: the `src` does not refer into the vault.
   */
  readonly isVaultReference: false;
}

/**
 * What {@link resolveHtmlResourceSrc} answers.
 */
export type HtmlResourceSrcResolution = ExternalHtmlResourceSrcResolution | VaultHtmlResourceSrcResolution;

/**
 * Parameters for {@link resolveHtmlResourceSrc}.
 */
export interface ResolveHtmlResourceSrcParams {
  /**
   * The Obsidian application instance.
   */
  readonly app: App;

  /**
   * The path of the note holding the tag.
   */
  readonly sourcePath: string;

  /**
   * The `src` attribute value, as {@link getHtmlResourceSrc} returns it.
   */
  readonly src: string;
}

/**
 * The answer of {@link resolveHtmlResourceSrc} for a `src` that refers into the vault.
 */
export interface VaultHtmlResourceSrcResolution {
  /**
   * The file the reading view shows, or `null` when the reference is broken.
   */
  readonly file: null | TFile;

  /**
   * Always `true`: the `src` refers into the vault.
   */
  readonly isVaultReference: true;

  /**
   * The linkpath resolved, as {@link getHtmlResourceLinkpath} normalized it.
   */
  readonly linkpath: string;
}

/**
 * Normalizes a vault-reference `src` into the linkpath Obsidian resolves: `decodeURI`, falling back to the raw value
 * when it is not valid percent-encoding, then no-break spaces to spaces, trimmed, in Unicode NFC.
 *
 * @param src - The `src` attribute value.
 * @returns The linkpath.
 */
export function getHtmlResourceLinkpath(src: string): string {
  return decodeUriSafe(src).replaceAll(NO_BREAK_SPACE, ' ').trim().normalize('NFC');
}

/**
 * Reads the `src` attribute of one opening HTML resource tag (`<img>`, `<audio>`, `<video>` or `<source>`).
 *
 * The tag is parsed into an inert document, so character references such as `&amp;` decode exactly as the reading
 * view sees them, and nothing loads.
 *
 * @param tagHtml - The HTML of the opening tag, such as an `<img>` with a `src` attribute.
 * @returns The `src` value, or `null` when the tag has no `src` or is not one of the four resource tags (an
 *   `<iframe>` included, which Obsidian never resolves).
 */
export function getHtmlResourceSrc(tagHtml: string): null | string {
  const element = new DOMParser().parseFromString(`<!doctype html><body>${tagHtml}`, 'text/html').body.firstElementChild;
  return element && RESOURCE_TAG_NAMES.has(element.localName) ? element.getAttribute('src') : null;
}

/**
 * Tells whether a `src` refers into the vault, by Obsidian's own test: it starts with `./` or `../`, or holds no
 * `:`. So `http:`, `data:`, `app:` and `file:` sources are not vault references.
 *
 * @param src - The `src` attribute value.
 * @returns `true` when the reading view would resolve it in the vault.
 */
export function isVaultResourceSrc(src: string): boolean {
  return src.startsWith('./') || src.startsWith('../') || !src.includes(':');
}

/**
 * Resolves the `src` of an HTML resource tag to a vault file, as the reading view does.
 *
 * @param params - The parameters.
 * @returns For an empty `src` or one that is not a vault reference, an {@link ExternalHtmlResourceSrcResolution},
 *   because the reading view leaves it alone. Otherwise a {@link VaultHtmlResourceSrcResolution}, whose `file` is
 *   `null` for a broken reference.
 */
export function resolveHtmlResourceSrc(params: ResolveHtmlResourceSrcParams): HtmlResourceSrcResolution {
  const {
    app,
    sourcePath,
    src
  } = params;
  if (!src || !isVaultResourceSrc(src)) {
    return { isVaultReference: false };
  }
  const linkpath = getHtmlResourceLinkpath(src);
  return { file: app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath), isVaultReference: true, linkpath };
}

function decodeUriSafe(src: string): string {
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
}
