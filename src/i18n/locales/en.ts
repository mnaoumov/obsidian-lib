/**
 * @file
 *
 * This file defines the English translations for the `i18n` module.
 */

/**
 * The English translations.
 */
export const en = {
  obsidianLib: {
    asyncWithNotice: {
      operation: 'Operation',
      runningTime: 'Running for {{duration}} milliseconds...',
      terminateOperation: 'You can terminate the operation by clicking the button below, but be aware it might leave the vault in an inconsistent state.',
      timedOut: 'The operation timed out after {{duration, number}} milliseconds.'
    },
    bugReport: {
      clipboardCopied: 'The bug report is too long for a link, so it was copied to your clipboard. Paste it into the Environment field of the form that opens.',
      continue: 'Continue',
      copyManuallyMessage: 'The bug report is too long for a link, and it could not be copied to your clipboard. Copy the text below, then paste it into the Environment field of the form that opens.',
      copyManuallyTitle: 'Copy the bug report',
      openIssueForm: 'Open the issue form',
      potentiallyPrivate: 'Can contain private data, such as file names, notes or secrets. Left out unless you switch it on.',
      previewHeading: 'This exact text will be put into the issue form. Nothing is sent until you submit the form on GitHub.',
      reviewMessage: 'Choose which diagnostics to include in the bug report. Logs and settings can contain private data, such as file names, note content, tokens or passwords: check the preview before you continue.',
      reviewTitle: 'Review the bug report'
    },
    bulkOperation: {
      noOperations: 'No bulk operation of this plugin was found in the vault repository.',
      notActive: 'Bulk operation commits are off, or the vault is not in a git repository.',
      recoveredInterrupted: 'A bulk operation was interrupted. Its changes were committed as {{operationId}} interrupted.',
      resumedAfterRecovery: 'The lock of {{recoveredOperationId}} went stale while it ran, so its changes so far were committed as {{recoveredOperationId}} interrupted, and the rest as {{operationId}}. Undoing the whole operation takes reverting both.',
      revertConflict: 'Reverting {{operationId}} stopped on a conflict. The vault repository is left mid-revert: resolve the conflicts, then run git revert --continue, or git revert --abort to give up.',
      reverted: 'Reverted {{operationId}}.',
      revertFailed: 'Failed to revert {{operationId}}: {{error}}',
      selectOperation: 'Select a bulk operation to undo'
    },
    buttons: {
      cancel: 'Cancel',
      ok: 'OK',
      undo: 'Undo'
    },
    callout: {
      loadContent: 'Load content for callout'
    },
    changelogNotice: {
      changelogDescription: 'What changed in version {{version}} and before it.',
      changelogName: 'Changelog',
      close: 'Close',
      everyUpdate: 'Every update',
      heading: 'Updates',
      majorAndMinorUpdates: 'Major and minor updates',
      majorUpdates: 'Major updates',
      never: 'Never',
      neverShowAgain: 'Don\'t show again',
      neverShowAnyAgain: 'Don\'t show any again',
      showChangelogOnDescription: 'After the plugin updates, which updates show a notice linking to what changed. A major update changes the first number of the version (2.0.0), a minor update the second (1.3.0), and every other update is a fix (1.2.1). A release with notes to read, such as one that moves a setting, shows it for any choice but Never. The notice never opens a window over your workspace and hides by itself, and its Don\'t show again button sets this to never.',
      showChangelogOnName: 'Show changelog on',
      updated: '{{pluginName}} updated to {{version}}.',
      whatsNew: 'What\'s new'
    },
    codeBlockBuilder: {
      copied: 'Code block copied to the clipboard.',
      copy: 'Copy the code block',
      copyFailed: 'Failed to copy the code block to the clipboard.',
      insert: 'Insert into the note',
      insertUnavailable: 'Open a note in an editor to insert the code block.',
      invalidValue: 'The value does not match the expected pattern.',
      output: 'Output',
      reset: 'Reset to {{value}}',
      rootFolder: '(vault root)',
      title: 'Code block builder'
    },
    commands: {
      openDemoVault: 'Open demo vault',
      openSettings: 'Open settings',
      reportBug: 'Report a bug',
      requestFeature: 'Request a feature',
      startDiscussion: 'Start a discussion',
      undoBulkOperation: 'Undo a bulk operation...',
      unlockActiveNote: 'Unlock active note'
    },
    commandSwitches: {
      allCommandsDescription: 'Hide all in menus takes every command below out of the context menus. Hide all in palette takes every command below out of the command palette, and stops their hotkeys. Reset shows every command again and puts the submenu setting back on its default.',
      allCommandsName: 'All commands',
      commandDescription: 'Whether the context menus offer this command. The command palette and its hotkeys do not depend on this switch.',
      communityPaletteHeading: 'Community commands in the command palette',
      heading: 'Commands and menus',
      hideAll: 'Hide all in menus',
      hideAllInPalette: 'Hide all in palette',
      paletteCommandDescription: 'Show in command palette. While hidden, the command\'s hotkeys do nothing; they work again once it is shown.',
      paletteHeading: 'Commands in the command palette',
      reset: 'Reset',
      submenuDescription: 'Whether the commands this plugin adds to a context menu (the editor menu, the margin menu, and the file and folder menus) are grouped under one entry that opens them as a submenu. With it off, every command is listed in the menu itself.',
      submenuName: 'Group commands into a submenu'
    },
    copyableValue: {
      copy: 'Copy'
    },
    coreCommandReplacement: {
      conflict: '{{ownerPluginName}} already replaces the built-in command {{coreCommandId}}, so {{pluginName}} leaves it to that plugin.',
      disable: 'Disable the built-in {{featureName}}',
      keepBoth: 'Keep both',
      notice: '{{pluginName}} can replace the built-in {{featureName}}: its hotkeys and commands then open {{pluginName}} instead, and the built-in commands leave the command palette.',
      replace: 'Replace the built-in {{featureName}} (recommended)',
      settingDescription: 'The hotkeys of the built-in commands {{commandNames}} open this plugin\'s commands instead, and the built-in commands leave the command palette. The Hotkeys settings still list them.',
      settingName: 'Replace the built-in {{featureName}}'
    },
    dataview: {
      itemsPerPage: 'Items per page:',
      jumpToPage: 'Jump to page:',
      pageHeader: 'Page {{pageNumber, number}} of {{totalPages, number}}, Total items: {{totalItems, number}}'
    },
    hotkey: {
      clear: 'Clear hotkey',
      notSet: 'Not set',
      pressHotkey: 'Press a hotkey...'
    },
    list: {
      add: 'Add',
      empty: 'No items',
      moveDown: 'Move down',
      moveUp: 'Move up',
      remove: 'Remove'
    },
    menu: {
      copy: 'Copy'
    },
    metadataCache: {
      getBacklinksForFilePath: 'Get backlinks for {{filePath}}'
    },
    notices: {
      attachmentIsStillUsed: 'Attachment {{attachmentPath}} is still used by other notes. It will not be deleted.',
      attachmentRescued: 'Attachment {{attachmentPath}} is still used by other notes. It was moved to {{newAttachmentPath}}.',
      closeAriaLabel: 'Close',
      dataFileUnparseable: 'The settings file {{path}} is not valid JSON, so its settings could not be loaded. The file was left untouched.',
      dataFileUnparseableCopyKept: 'The settings file {{path}} is not valid JSON, so its settings could not be loaded. The file was left untouched, and a copy of it was kept on this device.',
      dataFileUnreadable: 'The settings file {{path}} could not be read, so its settings could not be loaded. The file was left untouched. Turn the plugin off and on again to retry.',
      failedToOpenUrl: 'Failed to open {{url}}',
      pluginLoadPaused: 'Loading is paused until the previous unload of this plugin finishes. Please wait...',
      pluginLoadPauseTimedOut: 'The previous unload of this plugin did not finish in time, so the plugin is loading anyway.',
      undoFailed: 'Undo failed: {{message}}',
      undone: 'Undone.',
      unhandledError: 'An unhandled error occurred. Please check the console for more information.',
      waitingForObsidianIndexing: 'Waiting for Obsidian indexing to finish...'
    },
    orphanPrompt: {
      disable: 'Disable',
      keep: 'Keep',
      notice: 'No enabled plugin needs {{pluginName}} any more. It was there for {{dependentPluginNames}}. Disable or uninstall it, or keep it?',
      uninstall: 'Uninstall'
    },
    pathSettings: {
      invalidGlob: 'Invalid glob pattern: {{glob}} ({{reason}})',
      invalidRegularExpression: 'Invalid regular expression: {{regExp}} ({{reason}})',
      trailingEscape: 'it ends with an unescaped \\',
      unclosedCharacterClass: 'a [ character class is never closed with ]'
    },
    pluginConflict: {
      blockedNotice: '{{pluginName}} does nothing while {{conflictingPluginName}} is enabled. Update or disable it to continue.',
      conflictAppearedNotice: '{{conflictingPluginName}} is now enabled, so {{pluginName}} has stopped working. Update or disable it to resume.',
      disable: 'Disable {{conflictingPluginName}}',
      settingsHeading: 'Conflicting plugin',
      warningNotice: '{{pluginName}} and {{conflictingPluginName}} overlap, and both are running.'
    },
    pluginDependency: {
      alreadyUpToDate: '{{dependencyPluginName}} is already at its latest release. {{pluginName}} needs a version that has not been released yet.',
      belowMinPluginVersionNotice: '{{pluginName}} needs {{dependencyPluginName}} {{minPluginVersion}} or newer, and the installed version is {{installedVersion}}. Update it to resume.',
      blockedNotice: '{{pluginName}} does nothing until {{dependencyPluginName}} is installed and enabled.',
      dependencyLostNotice: '{{dependencyPluginName}} is no longer available, so {{pluginName}} has stopped working. Bring it back to resume.',
      noReadableApiNotice: '{{dependencyPluginName}} is enabled but publishes no API {{pluginName}} can read, so {{pluginName}} does nothing. Update {{dependencyPluginName}} to resume.',
      openDependencySettings: 'Open {{dependencyPluginName}} settings',
      settingsHeading: 'Required plugin missing',
      unknownVersion: 'unknown',
      update: 'Update {{dependencyPluginName}}',
      updated: '{{dependencyPluginName}} is updated.',
      updateFailed: 'Failed to update {{dependencyPluginName}}. Check the console for more information.',
      versionMismatchNotice: '{{pluginName}} needs a version of {{dependencyPluginName}} whose API version matches {{apiVersionRange}}, and the installed version is {{installedVersion}}. Update it to resume.'
    },
    pluginRequirement: {
      enable: 'Enable {{requiredPluginName}}',
      enableFailed: 'Failed to enable {{requiredPluginName}}. Check the console for more information.',
      invalidVersionNotice: '{{pluginName}} needs {{requiredPluginName}} {{minPluginVersion}} or newer, and the installed version cannot be read. Update {{requiredPluginName}}.',
      notEnabledNotice: '{{pluginName}} needs {{requiredPluginName}}, which is installed but not enabled.',
      notInstalledNotice: '{{pluginName}} needs {{requiredPluginName}}, which is not installed.',
      notLoadedNotice: '{{pluginName}} needs {{requiredPluginName}}, which is enabled but did not load. Enable it again, or check the console for its error.',
      openCommunityPlugins: 'Open community plugins',
      outdatedNotice: '{{pluginName}} needs {{requiredPluginName}} {{minPluginVersion}} or newer. Update {{requiredPluginName}}.',
      shapeMismatchNotice: '{{requiredPluginName}} is running, but not in a form {{pluginName}} can use. Update {{requiredPluginName}}.'
    },
    pluginSuggestion: {
      enable: 'Enable',
      install: 'Install and enable',
      installed: '{{pluginName}} is installed and enabled.',
      installFailed: 'Failed to install {{pluginName}}. Check the console for more information.',
      notNow: 'Not now'
    },
    prompt: {
      hideValue: 'Hide the value',
      showValue: 'Show the value'
    },
    queue: {
      flushQueue: 'Flush queue'
    },
    releaseAsset: {
      consentMessage: '{{fileName}} ({{size}}) will be downloaded from {{host}} and kept on this device, so it is downloaded only once.',
      consentMessageUnknownSize: '{{fileName}} will be downloaded from {{host}} and kept on this device, so it is downloaded only once.',
      consentTitle: 'Download {{fileName}}?',
      download: 'Download'
    },
    releaseNotes: {
      fullChangelog: 'Full changelog',
      title: '{{pluginName}} release notes'
    },
    renameDeleteHandler: {
      handleDelete: 'Handle delete: {{filePath}}',
      handleOrphanedRenames: 'Handle orphaned renames',
      handleRename: 'Handle rename: {{oldPath}} -> {{newPath}}',
      updatedLinks: 'Updated {{linksCount, number}} links in {{filesCount, number}} files.'
    },
    resourceLock: {
      lockedByTooltip: 'Locked by',
      lockedNoteTooltip: 'This note is locked while an operation is in progress.',
      unlockConfirmMessage: 'This will cancel the operation(s) currently holding a lock on this note and may leave the vault in an inconsistent state. The note is locked by:',
      unlockConfirmTitle: 'Unlock note?',
      unlockMenuItem: 'Unlock'
    },
    settingsManagement: {
      copyManuallyMessage: 'The settings could not be copied to your clipboard. Copy the text below.',
      copyManuallyTitle: 'Copy the settings',
      description: 'Reset every setting to its default, or copy the settings to the clipboard as JSON and import them back, on this device or another one. The settings in use are kept as a recovery copy on this device before a reset or an import.',
      export: 'Export to clipboard',
      exported: 'The settings were copied to the clipboard.',
      import: 'Import from clipboard',
      importConfirmMessage: 'Replace every setting with the ones in the clipboard? A setting the clipboard lacks is reset to its default.',
      importConfirmTitle: 'Import the settings?',
      imported: 'The settings were imported.',
      importedInvalid: 'These imported settings are not valid, so their defaults are used until you fix them: {{propertyNames}}',
      importedUnknown: 'These imported keys name no setting and were ignored: {{propertyNames}}',
      importFailed: 'The settings were not imported: {{message}}',
      importPasteTitle: 'Paste the settings JSON',
      name: 'Manage settings',
      recoveryCopies: 'Recovery copies ({{count}})',
      recoveryCopiesMessage: 'Copies of the settings file kept on this device before something could lose what it held. Restore one, or copy the text of a damaged one to repair it by hand.',
      recoveryCopiesTitle: 'Recovery copies on this device',
      recoveryCopyCopyManuallyMessage: 'The text could not be copied to your clipboard. Copy it below, repair it, then import it with the Import from clipboard button.',
      recoveryCopyCopyManuallyTitle: 'Copy the recovery copy',
      recoveryCopyCopyText: 'Copy text',
      recoveryCopyHeading: '{{date}}: {{reason}}',
      recoveryCopyReasonInvalidJson: 'the file was damaged and could not be read',
      recoveryCopyReasonLossyRewrite: 'kept before the settings were replaced or rewritten',
      recoveryCopyRestore: 'Restore',
      recoveryCopyRestoreConfirmMessage: 'Replace the settings in use with the copy kept on {{date}}? The settings in use are kept as a recovery copy first.',
      recoveryCopyRestoreConfirmTitle: 'Restore this copy?',
      recoveryCopyRestored: 'The recovery copy was restored.',
      recoveryCopyRestoreFailed: 'The recovery copy was not restored: {{message}}',
      recoveryCopyTextCopied: 'The text of the recovery copy was copied to the clipboard. Repair it, then import it with the Import from clipboard button.',
      reset: 'Reset to defaults',
      resetConfirmMessage: 'Reset every setting to its default?',
      resetConfirmTitle: 'Reset the settings?',
      resetDone: 'The settings were reset to their defaults.'
    },
    settingsPresets: {
      applied: 'The settings were applied. Undo in Quick setup puts the earlier ones back.',
      appliedChanges: 'These settings were changed:',
      apply: 'Apply',
      change: '{{name}}: {{oldValue}} → {{newValue}}',
      confirmMessage: 'These settings will change. Every other setting stays as it is.',
      empty: '(empty)',
      firstRun: 'Installed, and doing nothing yet. Use the recommended settings, or choose your own.',
      firstRunNoPresets: 'Installed, and doing nothing yet. Turn on what you need in the settings.',
      goToSettings: 'Go to settings',
      nothingToChange: 'These settings are already in use.',
      nothingToUndo: 'These settings were changed again since, so there is nothing to undo.',
      off: 'off',
      on: 'on',
      quickSetup: 'Quick setup',
      refused: 'Nothing was changed, because the plugin refused these values: {{message}}',
      selectTitle: 'Which settings do you want to use?',
      undone: 'The earlier settings are back.',
      useRecommended: 'Use recommended settings'
    },
    validation: {
      controlCharacter: '{{name}} contains a control character.',
      emptyName: 'The name is empty.',
      trailingCharacters: '{{name}} ends with a dot or a space, which Windows removes.',
      unsafeCharacters: '{{name}} contains characters that are not allowed: {{characters}}',
      windowsReservedName: '{{name}} is a device name Windows reserves, so the file cannot exist on Windows.'
    },
    vault: {
      processFile: 'Process file {{filePath}}'
    }
  }
} as const;
