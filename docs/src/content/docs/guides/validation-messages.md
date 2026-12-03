---
title: Validation messages
description: Show why a value is invalid in a persistent message under the field, the way Obsidian's Setting.setErrorMessage does, instead of a tooltip that fades.
---

A field whose value the plugin refuses should say why, and keep saying it while the value stays wrong. The browser's `setCustomValidity` alone does not do that: it marks the field invalid, but its message shows only as a bubble when the form reports, and the bubble fades after a few seconds. Obsidian `1.13.0` added `Setting.setErrorMessage(message)` for exactly this. It shows the message under the setting's control until it is cleared, and marks the row `is-invalid`.

Use both. `setCustomValidity` keeps the constraint state, so `:invalid` styling and `checkValidity()` keep working; `setErrorMessage` shows the message.

## A field in a `Setting` row

When you hold the `Setting`, call its own method, and clear it with `null`:

<!-- snippet-check: context declare const setting: import('obsidian').Setting; declare function isValidDate(value: string): boolean; -->

```ts
setting.addText((text) => {
  text.onChange((value) => {
    const message = isValidDate(value) ? '' : 'Enter a date as YYYY-MM-DD.';
    text.inputEl.setCustomValidity(message);
    setting.setErrorMessage(message || null);
  });
});
```

The message sits under the control, in the warning color of the current theme. Obsidian builds it as a `div.setting-item-error` inside the row's `.setting-item-control`, so a theme or snippet that styles setting errors styles yours too.

## A control without its `Setting`

Code that holds only a component, not the `Setting` it was added to, can build the same row error from any element inside the row with `setSettingRowErrorMessage`. It finds the nearest `.setting-item` and reuses a `.setting-item-error` already there. A row with several controls keeps one message per control, so clearing one does not hide another's. It does nothing for an element outside any row, so ask `isInSettingRow` first when such an element needs the message shown some other way:

<!-- snippet-check: context declare const inputEl: HTMLInputElement; declare const message: string; declare function showMessageNearby(message: string): void; -->

```ts
import {
  isInSettingRow,
  setSettingRowErrorMessage
} from '@mnaoumov/obsidian-lib/setting-error-message';

if (isInSettingRow(inputEl)) {
  setSettingRowErrorMessage(inputEl, message);
} else {
  showMessageNearby(message);
}
```

When the `Setting` is at hand, prefer its own `setErrorMessage`: `Setting.errorEl` does not learn about an element this function created, so mixing the two on one row can leave two messages.

## What the library does for you

- `PluginSettingsTabBase.bind` shows a bound control's validation message (the one `componentToPluginSettingsValueConverter` or `setProperty` returns, or the browser's own for a constraint such as `type="email"`) as the row error when the control sits in a setting row. A control outside any row keeps the floating tooltip under the field. `shouldShowValidationMessage: false` still turns both off and leaves only the hover tooltip.
- `prompt` shows its `valueValidator` message on a line under the input once the user has typed, and clears it once the value is valid. The browser bubble appears only when OK is refused.
- The code block builder's text fields show a `validationPattern` mismatch as the row error.
