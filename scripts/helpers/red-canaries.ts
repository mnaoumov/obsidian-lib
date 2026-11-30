/**
 * @file
 *
 * Reads a workaround-canary run and decides what the scheduled workflow tells the maintainers. A canary that fails
 * says the Obsidian under test no longer has the bug its workaround covers, so each red canary gets ONE open GitHub
 * issue per workaround id, naming the id and every Obsidian version it went red on. A run that never got as far as the
 * canaries (the instance did not boot, a file failed to load, nothing ran) is not a red canary: it opens no issue and
 * fails the run on its own message instead.
 *
 * The report is Vitest's `json` reporter output. Only the fields read here are typed.
 */

import { WORKAROUND_CANARY_TEST_NAME_PREFIX } from '@mnaoumov/obsidian-dev-toolkit/obsidian-workarounds';

/**
 * The error name every test of a project throws when its Obsidian global setup failed.
 */
export const INTEGRATION_SETUP_FAILED_ERROR_NAME = 'IntegrationSetupFailedError';

const CANARY_TITLE_REG_EXP = new RegExp(`^${WORKAROUND_CANARY_TEST_NAME_PREFIX} ([a-z0-9]+(?:-[a-z0-9]+)*): `);
const MAX_FAILURE_MESSAGE_LENGTH = 3000;

/**
 * Parameters for {@link buildCanaryIssueText}.
 */
export interface BuildCanaryIssueTextParams {
  /**
   * The Obsidian channel the run asked for, such as `catalyst-latest`.
   */
  readonly channel: string;

  /**
   * The red canary.
   */
  readonly redCanary: RedCanary;

  /**
   * The workflow run, when known.
   */
  readonly runUrl: null | string;

  /**
   * The concrete Obsidian version the run booted.
   */
  readonly version: string;
}

/**
 * What to do about one red canary.
 */
export type CanaryIssueAction = CreateCanaryIssueAction | ExistingCanaryIssueAction;

/**
 * The Vitest JSON report, as far as it is read here.
 */
export interface CanaryReport {
  /**
   * The test files.
   */
  readonly testResults: readonly CanaryReportFile[];
}

/**
 * One test of the Vitest JSON report.
 */
export interface CanaryReportAssertion {
  /**
   * The failure messages, each with its stack.
   */
  readonly failureMessages?: readonly string[];

  /**
   * `passed`, `failed`, `skipped`, `pending`, `todo` or `disabled`.
   */
  readonly status: string;

  /**
   * The test's own title.
   */
  readonly title: string;
}

/**
 * One test file of the Vitest JSON report.
 */
export interface CanaryReportFile {
  /**
   * The file's tests.
   */
  readonly assertionResults: readonly CanaryReportAssertion[];

  /**
   * Why the file failed outside any test, such as a load error.
   */
  readonly message?: string;

  /**
   * The file path.
   */
  readonly name: string;

  /**
   * `passed` or `failed`.
   */
  readonly status: string;
}

/**
 * What a run amounted to.
 */
export interface CanaryRunVerdict {
  /**
   * Why the run proves nothing about the canaries; empty when it does.
   */
  readonly infrastructureProblems: readonly string[];

  /**
   * How many canaries passed.
   */
  readonly passedCount: number;

  /**
   * The canaries that went red.
   */
  readonly redCanaries: readonly RedCanary[];
}

/**
 * Open a new issue for the id.
 */
export interface CreateCanaryIssueAction {
  /**
   * The action kind.
   */
  readonly kind: 'create';
}

/**
 * The issue state {@link planCanaryIssueAction} decides from.
 */
export interface ExistingCanaryIssue {
  /**
   * The issue body and every comment body.
   */
  readonly bodies: readonly string[];

  /**
   * The issue number.
   */
  readonly number: number;
}

/**
 * Comment on the open issue, or leave it alone because it already names this version.
 */
export interface ExistingCanaryIssueAction {
  /**
   * The open issue.
   */
  readonly issueNumber: number;

  /**
   * The action kind.
   */
  readonly kind: 'comment' | 'none';
}

/**
 * A canary that went red.
 */
export interface RedCanary {
  /**
   * The first failure message, trimmed to a length an issue body can carry.
   */
  readonly failureMessage: string;

  /**
   * The workaround id the canary names.
   */
  readonly id: string;

  /**
   * The full test title.
   */
  readonly title: string;
}

/**
 * Builds the issue or comment text for a red canary. It carries a hidden marker naming the id and the version, which
 * is how a later run knows that version is already reported.
 *
 * @param params - The {@link BuildCanaryIssueTextParams}.
 * @returns The Markdown text.
 */
export function buildCanaryIssueText(params: BuildCanaryIssueTextParams): string {
  const { channel, redCanary, runUrl, version } = params;
  return [
    buildCanaryVersionMarker(redCanary.id, version),
    `The workaround canary for \`${redCanary.id}\` went red on Obsidian \`${version}\` (\`${channel}\`).`,
    '',
    'A red canary usually means this Obsidian no longer has the bug the workaround covers. Confirm it from the failure '
    + 'below, then remove the workaround, its marker and its canary in one commit, or gate the workaround by app version '
    + 'while the latest public Obsidian still needs it. See the `Obsidian workaround canaries` section of `AGENTS.md`.',
    '',
    `- Test: \`${redCanary.title}\``,
    ...(runUrl === null ? [] : [`- Run: ${runUrl}`]),
    '',
    '```text',
    redCanary.failureMessage,
    '```'
  ].join('\n');
}

/**
 * Builds the title of the one issue a workaround id gets.
 *
 * @param id - The workaround id.
 * @returns The title.
 */
export function buildCanaryIssueTitle(id: string): string {
  return `Workaround canary red: ${id}`;
}

/**
 * Builds the hidden marker that records a version as reported.
 *
 * @param id - The workaround id.
 * @param version - The Obsidian version.
 * @returns An HTML comment.
 */
export function buildCanaryVersionMarker(id: string, version: string): string {
  return `<!-- workaround-canary: ${id} @ ${version} -->`;
}

/**
 * Reads a canary run's report.
 *
 * @param report - The Vitest JSON report.
 * @returns The verdict.
 */
export function classifyCanaryReport(report: CanaryReport): CanaryRunVerdict {
  const infrastructureProblems: string[] = [];
  const redCanaries: RedCanary[] = [];
  let passedCount = 0;

  for (const file of report.testResults) {
    if (file.status === 'failed' && file.assertionResults.length === 0) {
      infrastructureProblems.push(`${file.name} failed outside any test: ${file.message ?? '(no message)'}`);
    }

    for (const assertion of file.assertionResults) {
      const id = CANARY_TITLE_REG_EXP.exec(assertion.title)?.[1];
      if (id === undefined) {
        continue;
      }
      if (assertion.status === 'passed') {
        passedCount++;
        continue;
      }
      if (assertion.status !== 'failed') {
        continue;
      }
      const failureMessage = assertion.failureMessages?.[0] ?? '(no failure message)';
      if (failureMessage.includes(INTEGRATION_SETUP_FAILED_ERROR_NAME)) {
        infrastructureProblems.push(`${assertion.title}: the Obsidian instance did not set up: ${firstLine(failureMessage)}`);
        continue;
      }
      redCanaries.push({ failureMessage: trimMessage(failureMessage), id, title: assertion.title });
    }
  }

  if (passedCount === 0 && redCanaries.length === 0 && infrastructureProblems.length === 0) {
    infrastructureProblems.push('No canary ran, so the run proves nothing.');
  }

  return { infrastructureProblems, passedCount, redCanaries };
}

/**
 * Decides what to do about one red canary.
 *
 * @param existingIssue - The open issue titled for its id, or `null`.
 * @param marker - The marker for the id and the version under test.
 * @returns The action.
 */
export function planCanaryIssueAction(existingIssue: ExistingCanaryIssue | null, marker: string): CanaryIssueAction {
  if (existingIssue === null) {
    return { kind: 'create' };
  }
  if (existingIssue.bodies.some((body) => body.includes(marker))) {
    return { issueNumber: existingIssue.number, kind: 'none' };
  }
  return { issueNumber: existingIssue.number, kind: 'comment' };
}

function firstLine(message: string): string {
  return message.split('\n', 1)[0] ?? '';
}

function trimMessage(message: string): string {
  return message.length <= MAX_FAILURE_MESSAGE_LENGTH ? message : `${message.slice(0, MAX_FAILURE_MESSAGE_LENGTH)}\n...`;
}
