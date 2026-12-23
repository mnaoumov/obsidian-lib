/**
 * @file
 *
 * The front matter key a plugin reads its per-note settings from.
 *
 * This module imports nothing on purpose, so a tool that runs outside Obsidian, such as an ESLint rule, can load it.
 */

const APOSTROPHE_REG_EXP = /['’]/gu;
const WORD_REG_EXP = /\p{Lu}+(?!\p{Ll})|\p{Lu}?(?:(?!\p{Lu})[\p{L}\p{M}])+|\p{N}+/gu;

/**
 * Gets the front matter key that holds a plugin's per-note settings: the plugin's name in camelCase.
 *
 * `CodeScript Toolkit` gives `codeScriptToolkit`. An acronym is cased as a word, so `Embed HTML` gives `embedHtml`. A character that is neither a letter nor a digit separates words and is dropped, except an apostrophe, which is dropped without separating them.
 *
 * @param pluginName - The plugin's name, as its `manifest.json` spells it.
 * @returns The front matter key. It is empty when the name holds no letter and no digit.
 */
export function getNoteSettingsKey(pluginName: string): string {
  const words = pluginName.normalize('NFC').replaceAll(APOSTROPHE_REG_EXP, '').match(WORD_REG_EXP) ?? [];
  return words.map((word, index) => {
    const lowerCasedWord = word.toLowerCase();
    return index === 0 ? lowerCasedWord : lowerCasedWord.charAt(0).toUpperCase() + lowerCasedWord.slice(1);
  }).join('');
}
