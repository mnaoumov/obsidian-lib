/**
 * @file
 *
 * Runs only the Obsidian workaround canaries: the integration tests whose title starts with
 * `workaround canary`. A red canary means the Obsidian under test fixed a bug a workaround here covers, and its
 * title names that workaround. The `obsidian-dev-toolkit/workaround-canary` ESLint rule pairs every workaround marker
 * with its canary.
 *
 * Arguments after the script name reach vitest, so `.github/workflows/workaround-canaries.yml` can ask for a JSON
 * report, which `scripts/report-red-canaries.ts` reads. `OBSIDIAN_TEST_*` variables pick the Obsidian it boots
 * (`scripts/helpers/obsidian-test-transport-env.ts`).
 */

import { WORKAROUND_CANARY_TEST_NAME_PREFIX } from '@mnaoumov/obsidian-dev-toolkit/obsidian-workarounds';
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
      WORKAROUND_CANARY_TEST_NAME_PREFIX,
      ...extraVitestArguments
    ],
    { env: buildIntegrationTestVitestEnv() }
  );
});
