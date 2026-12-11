import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const readText = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

describe('project setup', () => {
  it('pins in .nvmrc a Node version accepted by package.json engines', () => {
    const nvmrc = readText('.nvmrc').trim();
    const { engines } = JSON.parse(readText('package.json')) as { engines: { node: string } };
    const [major, minor, patch] = nvmrc.split('.').map(Number);
    const accepted = engines.node.split('||').some((range) => {
      const [rMajor, rMinor, rPatch] = range.trim().replace('^', '').split('.').map(Number);
      if (major !== rMajor) return false;
      if ((minor ?? 0) !== (rMinor ?? 0)) return (minor ?? 0) > (rMinor ?? 0);
      return (patch ?? 0) >= (rPatch ?? 0);
    });

    expect(accepted).toBe(true);
  });
});

describe('docker workflow', () => {
  const workflow = readText('.github/workflows/docker.yml');
  const tagStart = workflow.indexOf('if [ "$GITHUB_REF_TYPE" = "tag" ]');
  const elseStart = workflow.indexOf('\n          else\n', tagStart);
  const tagBranch = workflow.slice(tagStart, elseStart);
  const branchBuild = workflow.slice(elseStart, workflow.indexOf('\n          fi\n', elseStart));

  it('SEG-19 the workflow runs on pushes to main and on version tags', () => {
    expect(workflow).toContain('branches: [main]');
    expect(workflow).toContain("tags: ['v*']");
  });

  it('SEG-19 a version tag publishes the version and major.minor tags and never latest', () => {
    expect(tagBranch).toContain('$IMAGE:$version');
    expect(tagBranch).toContain('$IMAGE:${version%.*}');
    expect(tagBranch).not.toContain('latest');
    expect(tagBranch).not.toContain('sha-');
  });

  it('SEG-19 latest and the short SHA tags are only published from main', () => {
    expect(branchBuild).toContain('$IMAGE:latest');
    expect(branchBuild).toContain('$IMAGE:sha-');
    expect(workflow.match(/:latest/g)).toHaveLength(1);
  });

  it('SEG-19 the publish job reads the computed tags and the pull request builds stay unpublished', () => {
    expect(workflow).toContain('${{ steps.tags.outputs.list }}');
    expect(workflow).toContain("if: github.event_name == 'push'");
  });
});

interface WorkflowStep {
  id?: string;
  if?: string;
  uses?: string;
  env?: Record<string, string>;
  run?: string;
}

interface WorkflowJob {
  if?: string;
  permissions?: Record<string, string>;
  steps: WorkflowStep[];
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, WorkflowJob>;
}

const workflowFiles = readdirSync(new URL('../.github/workflows/', import.meta.url)).filter(
  (file) => file.endsWith('.yml'),
);
const readWorkflow = (file: string) => parse(readText(`.github/workflows/${file}`)) as Workflow;
const autoMergeJob = () => {
  const job = readWorkflow('dependabot-auto-merge.yml').jobs['auto-merge'];
  if (!job) throw new Error('auto-merge job missing');
  return job;
};

describe('dependabot auto-merge workflow', () => {
  it('SEG-19 every action in the workflows is pinned by SHA', () => {
    const uses = workflowFiles.flatMap((file) =>
      Object.values(readWorkflow(file).jobs).flatMap((job) =>
        job.steps.flatMap((step) => (step.uses && !step.uses.startsWith('./') ? [step.uses] : [])),
      ),
    );

    expect(workflowFiles).toContain('dependabot-auto-merge.yml');
    expect(uses.length).toBeGreaterThan(0);
    for (const reference of uses) {
      expect(reference.split('@')[1]).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it('SEG-19 runs only for pull requests opened by dependabot', () => {
    const workflow = readWorkflow('dependabot-auto-merge.yml');

    expect(Object.keys(workflow.on)).toEqual(['pull_request']);
    expect(autoMergeJob().if).toBe(
      "github.event.pull_request.user.login == 'dependabot[bot]' && github.actor == 'dependabot[bot]'",
    );
  });

  it('SEG-19 grants the job only contents write and pull-requests write', () => {
    expect(readWorkflow('dependabot-auto-merge.yml').permissions).toEqual({});
    expect(autoMergeJob().permissions).toEqual({ contents: 'write', 'pull-requests': 'write' });
  });

  it('SEG-19 reads the update type with fetch-metadata and never merges a major update', () => {
    const steps = autoMergeJob().steps;
    const metadata = steps.find((step) => step.uses?.startsWith('dependabot/fetch-metadata@'));
    const merge = steps.find((step) => step.run?.includes('gh pr merge'));

    expect(metadata?.uses).toBe(
      'dependabot/fetch-metadata@25dd0e34f4fe68f24cc83900b1fe3fe149efef98',
    );
    expect(metadata?.id).toBe('metadata');
    expect(merge?.if).toBe(
      "steps.metadata.outputs.update-type == 'version-update:semver-patch' || steps.metadata.outputs.update-type == 'version-update:semver-minor'",
    );
    expect(merge?.if).not.toContain('semver-major');
    expect(merge?.run?.trim()).toBe(
      'gh pr merge --auto --merge --subject ":twisted_rightwards_arrows: merge: ${PR_TITLE} (#${PR_NUMBER})" "$PR_URL"',
    );
  });

  it('SEG-19 passes the title, number and url to the script only through env', () => {
    const merge = autoMergeJob().steps.find((step) => step.run?.includes('gh pr merge'));

    expect(merge?.env).toMatchObject({
      PR_TITLE: '${{ github.event.pull_request.title }}',
      PR_NUMBER: '${{ github.event.pull_request.number }}',
      PR_URL: '${{ github.event.pull_request.html_url }}',
    });
    expect(merge?.run).not.toContain('${{');
  });
});
