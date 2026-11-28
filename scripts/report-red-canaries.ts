/**
 * @file
 *
 * Reads the JSON report of a `test:canaries` run and opens or updates one GitHub issue per red workaround canary,
 * through the `gh` CLI. Run by `.github/workflows/workaround-canaries.yml` after the canaries:
 *
 * `jiti scripts/report-red-canaries.ts --report <path> --version <x.y.z> --channel <spec> [--dry-run]`
 *
 * It exits 1 when the run proves nothing about the canaries (the instance did not boot, nothing ran), so the workflow
 * shows that on its own message rather than as a red canary. `--dry-run` prints each issue action instead of taking it.
 * The decisions live in `scripts/helpers/red-canaries.ts`.
 */

import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import {
  parseArgs,
  promisify
} from 'node:util';

import type {
  CanaryReport,
  ExistingCanaryIssue
} from './helpers/red-canaries.ts';

import {
  buildCanaryIssueText,
  buildCanaryIssueTitle,
  buildCanaryVersionMarker,
  classifyCanaryReport,
  planCanaryIssueAction
} from './helpers/red-canaries.ts';

interface GhIssueComment {
  readonly body: string;
}

interface GhIssueListItem {
  readonly number: number;
  readonly title: string;
}

interface GhIssueView {
  readonly body: string;
  readonly comments: readonly GhIssueComment[];
}

const execFileAsync = promisify(execFile);

await wrapCliTask(async () => {
  const { values } = parseArgs({
    options: {
      'channel': { type: 'string' },
      'dry-run': { type: 'boolean' },
      'report': { type: 'string' },
      'version': { type: 'string' }
    }
  });
  const reportPath = requireOption(values.report, '--report');
  const version = requireOption(values.version, '--version');
  const channel = requireOption(values.channel, '--channel');
  const isDryRun = values['dry-run'] ?? false;

  const report = JSON.parse(await readFile(reportPath, 'utf-8')) as CanaryReport;
  const verdict = classifyCanaryReport(report);
  console.warn(`Obsidian ${version} (${channel}): ${String(verdict.passedCount)} canary(ies) green, ${String(verdict.redCanaries.length)} red.`);

  const runUrl = getRunUrl();
  for (const redCanary of verdict.redCanaries) {
    const title = buildCanaryIssueTitle(redCanary.id);
    const text = buildCanaryIssueText({ channel, redCanary, runUrl, version });
    const action = planCanaryIssueAction(await findOpenIssue(title), buildCanaryVersionMarker(redCanary.id, version));
    switch (action.kind) {
      case 'comment': {
        console.warn(`${redCanary.id}: ${isDryRun ? 'would comment' : 'commenting'} on #${String(action.issueNumber)}.`);
        if (!isDryRun) {
          await gh(['issue', 'comment', String(action.issueNumber), '--body', text]);
        }
        break;
      }
      case 'create': {
        console.warn(`${redCanary.id}: ${isDryRun ? 'would open' : 'opening'} an issue titled '${title}'.`);
        if (!isDryRun) {
          await gh(['issue', 'create', '--title', title, '--body', text]);
        }
        break;
      }
      case 'none': {
        console.warn(`${redCanary.id}: #${String(action.issueNumber)} already reports Obsidian ${version}.`);
        break;
      }
      default: {
        throw new Error('Unknown canary issue action.');
      }
    }
    if (isDryRun) {
      console.warn(text);
    }
  }

  if (verdict.infrastructureProblems.length > 0) {
    throw new Error(`The canary run proves nothing about the canaries:\n${verdict.infrastructureProblems.join('\n')}`);
  }
});

async function findOpenIssue(title: string): Promise<ExistingCanaryIssue | null> {
  const items = JSON.parse(await gh(['issue', 'list', '--state', 'open', '--search', `"${title}" in:title`, '--json', 'number,title'])) as GhIssueListItem[];
  const item = items.find((candidate) => candidate.title === title);
  if (item === undefined) {
    return null;
  }
  const view = JSON.parse(await gh(['issue', 'view', String(item.number), '--json', 'body,comments'])) as GhIssueView;
  return { bodies: [view.body, ...view.comments.map((comment) => comment.body)], number: item.number };
}

function getRunUrl(): null | string {
  const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId, GITHUB_SERVER_URL: serverUrl } = process.env;
  return repository === undefined || runId === undefined || serverUrl === undefined ? null : `${serverUrl}/${repository}/actions/runs/${runId}`;
}

async function gh(ghArguments: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('gh', [...ghArguments]);
  return stdout;
}

function requireOption(value: string | undefined, name: string): string {
  if (value === undefined || value.trim() === '') {
    throw new Error(`${name} is required.`);
  }
  return value.trim();
}
