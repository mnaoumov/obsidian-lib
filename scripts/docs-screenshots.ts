/**
 * @file
 *
 * Captures the setting components guide's screenshots in a real Obsidian and writes them over
 * `docs/src/content/docs/guides/images/setting-components/`. It runs only the desktop integration tests titled
 * `setting components guide screenshots`, with the variable that makes them write their frames.
 *
 * Arguments after the script name reach vitest.
 */

import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';
import { execFromRoot } from '@mnaoumov/typescript-dev-toolkit/root';
import process from 'node:process';

import {
  buildIntegrationTestVitestArguments,
  buildIntegrationTestVitestEnv
} from './helpers/integration-test-runs.ts';

const [, , ...extraVitestArguments] = process.argv;

await wrapCliTask(async () => {
  await execFromRoot(
    [
      'vitest',
      ...buildIntegrationTestVitestArguments({ env: process.env, projectName: 'obsidian-integration-tests' }),
      '--testNamePattern',
      'setting components guide screenshots',
      ...extraVitestArguments
    ],
    { env: { ...buildIntegrationTestVitestEnv(), OBSIDIAN_LIB_WRITE_GUIDE_SCREENSHOTS: '1' } }
  );
});
