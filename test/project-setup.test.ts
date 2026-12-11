import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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

  it('SEG-19 every action in the workflow is pinned by SHA', () => {
    const references = workflow.match(/uses:\s*\S+/g) ?? [];

    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) {
      expect(reference).toMatch(/@[0-9a-f]{40}$/);
    }
  });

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
