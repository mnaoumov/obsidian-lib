/**
 * @file
 *
 * The markdownlint configuration of this repository: the shared one, with the soft-break rule turned on and the
 * Obsidian `command-name-as-code` rule added.
 */

import type { MarkdownlintCli2ConfigurationSchema as MarkdownlintCli2ConfigSchema } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-types/@types/markdownlint-cli2-config-schema';

import { commandNameAsCodeRule } from '@mnaoumov/obsidian-dev-toolkit/linters/markdownlint-rules/command-name-as-code';
import { obsidianDevUtilsConfig } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-cli2-config';

export const config: MarkdownlintCli2ConfigSchema = {
  ...obsidianDevUtilsConfig,
  config: {
    ...obsidianDevUtilsConfig.config,
    // The guides name Obsidian commands, which are written as one code span over the whole name.
    'command-name-as-code': true,
    // Turned ON here, against the shared default of OFF: every paragraph in this repository's markdown is one
    // physical line, and the rule is what keeps hard wrapping from coming back.
    'no-soft-break-in-paragraph': true
  },
  customRules: [
    ...(obsidianDevUtilsConfig.customRules ?? []),
    commandNameAsCodeRule
  ]
};
