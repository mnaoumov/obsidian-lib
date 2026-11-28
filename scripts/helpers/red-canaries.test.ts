import {
  describe,
  expect,
  it
} from 'vitest';

import {
  buildCanaryIssueText,
  buildCanaryIssueTitle,
  buildCanaryVersionMarker,
  classifyCanaryReport,
  planCanaryIssueAction
} from './red-canaries.ts';

const CANARY_TITLE = 'workaround canary popout-has-no-status-bar: a popout still builds no status bar of its own';

describe('classifyCanaryReport', () => {
  it('reports a failed canary as red, with its id', () => {
    const verdict = classifyCanaryReport({
      testResults: [{
        assertionResults: [
          { failureMessages: ['AssertionError: expected true to be false'], status: 'failed', title: CANARY_TITLE },
          { status: 'passed', title: 'workaround canary load-data-hides-parse-error: loadData still answers ...' },
          { status: 'skipped', title: 'an ordinary test the name filter skipped' }
        ],
        name: 'a.obsidian.integration.test.ts',
        status: 'failed'
      }]
    });

    expect(verdict).toEqual({
      infrastructureProblems: [],
      passedCount: 1,
      redCanaries: [{ failureMessage: 'AssertionError: expected true to be false', id: 'popout-has-no-status-bar', title: CANARY_TITLE }]
    });
  });

  it('tells a setup failure from a red canary', () => {
    const verdict = classifyCanaryReport({
      testResults: [{
        assertionResults: [{ failureMessages: ['IntegrationSetupFailedError: no shell\n    at x'], status: 'failed', title: CANARY_TITLE }],
        name: 'a.obsidian.integration.test.ts',
        status: 'failed'
      }]
    });

    expect(verdict.redCanaries).toEqual([]);
    expect(verdict.infrastructureProblems).toEqual([`${CANARY_TITLE}: the Obsidian instance did not set up: IntegrationSetupFailedError: no shell`]);
  });

  it('reports a file that failed outside any test, and a run where no canary ran', () => {
    expect(
      classifyCanaryReport({
        testResults: [{ assertionResults: [], message: 'Failed to load', name: 'b.ts', status: 'failed' }]
      }).infrastructureProblems
    ).toEqual(['b.ts failed outside any test: Failed to load']);
    expect(classifyCanaryReport({ testResults: [] }).infrastructureProblems).toEqual(['No canary ran, so the run proves nothing.']);
  });

  it('trims a long failure message', () => {
    const verdict = classifyCanaryReport({
      testResults: [{ assertionResults: [{ failureMessages: ['x'.repeat(5000)], status: 'failed', title: CANARY_TITLE }], name: 'a', status: 'failed' }]
    });

    expect(verdict.redCanaries[0]?.failureMessage).toHaveLength(3004);
  });
});

describe('canary issue text', () => {
  it('names the id, the version and the run', () => {
    const text = buildCanaryIssueText({
      channel: 'catalyst-latest',
      redCanary: { failureMessage: 'AssertionError', id: 'popout-has-no-status-bar', title: CANARY_TITLE },
      runUrl: 'https://github.com/o/r/actions/runs/1',
      version: '1.16.0'
    });

    expect(text).toContain(buildCanaryVersionMarker('popout-has-no-status-bar', '1.16.0'));
    expect(text).toContain('`popout-has-no-status-bar` went red on Obsidian `1.16.0` (`catalyst-latest`)');
    expect(text).toContain('- Run: https://github.com/o/r/actions/runs/1');
    expect(buildCanaryIssueTitle('popout-has-no-status-bar')).toBe('Workaround canary red: popout-has-no-status-bar');
  });
});

describe('planCanaryIssueAction', () => {
  const marker = buildCanaryVersionMarker('a', '1.16.0');

  it('creates, comments, or does nothing', () => {
    expect(planCanaryIssueAction(null, marker)).toEqual({ kind: 'create' });
    expect(planCanaryIssueAction({ bodies: ['old', buildCanaryVersionMarker('a', '1.15.9')], number: 7 }, marker)).toEqual({ issueNumber: 7, kind: 'comment' });
    expect(planCanaryIssueAction({ bodies: [`x ${marker}`], number: 7 }, marker)).toEqual({ issueNumber: 7, kind: 'none' });
  });
});
