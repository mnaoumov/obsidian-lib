import {
  DEFAULT_VITEST_TEST_EXCLUDE,
  defineLibraryVitestConfig
} from '@mnaoumov/typescript-dev-toolkit/test-runners/vitest-config';

import { buildDesktopTestEnvironmentOptions } from './scripts/helpers/obsidian-test-transport-env.ts';
import { selfSourcePlugin } from './scripts/vitest-self-source.ts';

// The same budget `defineObsidianPluginVitestConfig` gives every plugin's Obsidian projects: it clears the
// transports' per-eval cap, so an over-long closure fails with the harness's own diagnosis. See
// docs/agents/integration-tests.md. Hooks take it too: under heavy load the setup file's
// one-eval style injection outran the 10 s default hook timeout (2026-11-26).
const INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS = 45_000;

const SHARED_RESOLVE = {
  alias: {
    obsidian: 'obsidian-test-mocks/obsidian'
  }
};

const SHARED_SERVER = {
  // eslint-disable-next-line unicorn/name-replacements -- `deps` is a Vitest config key.
  deps: {
    // The test-support package is processed by Vite, so its own imports of this package reach the sources through
    // `selfSourcePlugin` and its per-test reset touches the module instance the tests use.
    inline: ['@obsidian-typings', '@mnaoumov/obsidian-dev-toolkit']
  }
};

const INTEGRATION_TEST_FILES = 'src/**/*.integration.test.ts';
const OBSIDIAN_INTEGRATION_TEST_FILES = 'src/**/*.obsidian.integration.test.ts';
const DEMO_VAULT_HELPER_INTEGRATION_TEST_FILE = 'src/demo-vault-helper.obsidian.integration.test.ts';
const CONSUMER_LIB_INTEGRATION_TEST_FILE = 'src/integration-test-lib.obsidian.integration.test.ts';
const PLUGIN_API_INTEGRATION_TEST_FILE = 'src/plugin/plugin-api.obsidian.integration.test.ts';
const ANDROID_ONLY_INTEGRATION_TEST_FILES = 'src/**/*.android.obsidian.integration.test.ts';

// The Android project runs the mobile-only files and the cross-platform files verified on the emulator, not every
// cross-platform file: most were written against desktop only and have never run on a phone. Add a file here once
// it passes on Android.
const ANDROID_INTEGRATION_TEST_FILES = [
  ANDROID_ONLY_INTEGRATION_TEST_FILES,
  'src/command-handlers/open-bug-report-command-handler.obsidian.integration.test.ts',
  'src/components/embed-extensions-component.obsidian.integration.test.ts',
  'src/components/embeddable-markdown-editor-component.obsidian.integration.test.ts',
  'src/components/worker-component.obsidian.integration.test.ts',
  'src/request-url.obsidian.integration.test.ts'
];

// The same budget `defineObsidianPluginVitestConfig` gives every plugin's Android project: double the Appium transport's
// per-eval cap, so an over-long closure reports itself.
const ANDROID_TEST_TIMEOUT_IN_MILLISECONDS = 60_000;
const ANDROID_HOOK_TIMEOUT_MULTIPLIER = 4;

// The only file here that `vi.stubGlobal`s a DOM global the VM pool cannot redefine. See docs/agents/unit-tests.md.
const GLOBAL_STUB_TEST_FILES = ['src/is-in-obsidian.test.ts'];

const UNIT_TEST_SETUP_FILES = [
  'obsidian-test-mocks/vitest-setup',
  '@mnaoumov/obsidian-dev-toolkit/vitest-setup'
];

const BIG_TIMEOUT_IN_MILLISECONDS = 30_000;

// Each Obsidian project below owns a SEPARATE Obsidian instance; distinct ascending group orders run their tests one
// after another, so only one instance is ever busy. Vitest still runs every selected project's global setup up front,
// so `test:integration` invokes each project on its own to keep only one instance alive. See docs/agents/integration-tests.md.
const OBSIDIAN_SHARED_INSTANCE_GROUP_ORDER = 2;
const OBSIDIAN_DEMO_VAULT_HELPER_GROUP_ORDER = 3;
const OBSIDIAN_CONSUMER_LIB_GROUP_ORDER = 4;
const OBSIDIAN_PLUGIN_API_GROUP_ORDER = 5;
const OBSIDIAN_ANDROID_GROUP_ORDER = 6;

export default defineLibraryVitestConfig({
  plugins: [selfSourcePlugin('@mnaoumov/obsidian-lib')],
  projects: [
    {
      resolve: SHARED_RESOLVE,
      test: {
        environment: 'jsdom',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE, INTEGRATION_TEST_FILES, ...GLOBAL_STUB_TEST_FILES],
        include: ['src/**/*.test.ts'],
        name: 'unit-tests',
        pool: 'vmThreads',
        server: SHARED_SERVER,
        setupFiles: UNIT_TEST_SETUP_FILES
      }
    },
    {
      resolve: SHARED_RESOLVE,
      test: {
        environment: 'jsdom',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE],
        include: GLOBAL_STUB_TEST_FILES,
        name: 'unit-tests:global-stubs',
        server: SHARED_SERVER,
        setupFiles: UNIT_TEST_SETUP_FILES
      }
    },
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE],
        // The build and test scripts' own helpers; outside `src/`, so outside the coverage gate.
        include: ['scripts/**/*.test.ts'],
        name: 'unit-tests:scripts',
        setupFiles: []
      }
    },
    {
      resolve: SHARED_RESOLVE,
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE, OBSIDIAN_INTEGRATION_TEST_FILES],
        include: [INTEGRATION_TEST_FILES],
        name: 'integration-tests',
        server: SHARED_SERVER,
        setupFiles: [],
        testTimeout: BIG_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        // Unset `OBSIDIAN_TEST_*` variables keep the default Obsidian; the canary workflow pins one. See the helper.
        environmentOptions: buildDesktopTestEnvironmentOptions(),
        // These share ONE Obsidian instance and mutate its global state, so they run serially in one worker.
        exclude: [
          ...DEFAULT_VITEST_TEST_EXCLUDE,
          DEMO_VAULT_HELPER_INTEGRATION_TEST_FILE,
          CONSUMER_LIB_INTEGRATION_TEST_FILE,
          PLUGIN_API_INTEGRATION_TEST_FILE,
          ANDROID_ONLY_INTEGRATION_TEST_FILES
        ],
        fileParallelism: false,
        globalSetup: ['./scripts/integration-test-obsidian-global-setup.ts'],
        hookTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS,
        include: [OBSIDIAN_INTEGRATION_TEST_FILES],
        maxWorkers: 1,
        name: 'obsidian-integration-tests',
        sequence: { groupOrder: OBSIDIAN_SHARED_INSTANCE_GROUP_ORDER },
        setupFiles: [
          'obsidian-integration-testing/vitest-setup',
          './scripts/integration-test-obsidian-setup.ts'
        ],
        testTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        // Its OWN Obsidian instance and vault, so the bootstrap does not pollute the shared one.
        fileParallelism: false,
        globalSetup: ['./scripts/demo-vault-helper-global-setup.ts'],
        hookTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS,
        include: [DEMO_VAULT_HELPER_INTEGRATION_TEST_FILE],
        maxWorkers: 1,
        name: 'obsidian-integration-tests:demo-vault-helper',
        sequence: { groupOrder: OBSIDIAN_DEMO_VAULT_HELPER_GROUP_ORDER },
        setupFiles: ['obsidian-integration-testing/vitest-setup'],
        testTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        // Proves the CONSUMER wiring: a vault with NO plugin-under-test, the harness seeded as a consumer's
        // would be, and `setupFiles` naming the PUBLISHED setup endpoint on purpose.
        fileParallelism: false,
        globalSetup: ['./scripts/integration-test-consumer-lib-global-setup.ts'],
        hookTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS,
        include: [CONSUMER_LIB_INTEGRATION_TEST_FILE],
        maxWorkers: 1,
        name: 'obsidian-integration-tests:consumer-lib',
        sequence: { groupOrder: OBSIDIAN_CONSUMER_LIB_GROUP_ORDER },
        setupFiles: [
          'obsidian-integration-testing/vitest-setup',
          '@mnaoumov/obsidian-dev-toolkit/integration-test-setup'
        ],
        testTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        // Two separately bundled plugins in one vault: two copies of the library share one renderer.
        fileParallelism: false,
        globalSetup: ['./scripts/integration-test-plugin-api-global-setup.ts'],
        hookTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS,
        include: [PLUGIN_API_INTEGRATION_TEST_FILE],
        maxWorkers: 1,
        name: 'obsidian-integration-tests:plugin-api',
        sequence: { groupOrder: OBSIDIAN_PLUGIN_API_GROUP_ORDER },
        setupFiles: ['obsidian-integration-testing/vitest-setup'],
        testTimeout: INTEGRATION_TEST_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        // The shared harness plugin on the Android emulator, driven through Appium. See docs/agents/integration-tests.md.
        environmentOptions: {
          obsidianTransport: {
            appiumUrl: 'http://localhost:4723',
            avdName: 'obsidian_test',
            type: 'obsidian-android-appium'
          }
        },
        fileParallelism: false,
        globalSetup: ['./scripts/integration-test-obsidian-global-setup.ts'],
        hookTimeout: ANDROID_TEST_TIMEOUT_IN_MILLISECONDS * ANDROID_HOOK_TIMEOUT_MULTIPLIER,
        include: ANDROID_INTEGRATION_TEST_FILES,
        maxWorkers: 1,
        name: 'obsidian-integration-tests:android',
        sequence: { groupOrder: OBSIDIAN_ANDROID_GROUP_ORDER },
        setupFiles: [
          'obsidian-integration-testing/vitest-setup',
          './scripts/integration-test-obsidian-setup.ts'
        ],
        testTimeout: ANDROID_TEST_TIMEOUT_IN_MILLISECONDS
      }
    }
  ],
  resolve: SHARED_RESOLVE
});
