import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DesignCheck } from '../../src/design/check.js';
import { briefLine, findDesignContext, summarizeBrief } from '../../src/design/context.js';
import { findSkill, parseSkill } from '../../src/design/skills.js';
import { SKILL_ID } from '../../src/host/server.js';
import { SKILL_FILE } from '../../src/studio.js';

const BRIEF = `---
colors:
  primary: "#0f766e"
---
# DESIGN.md · Shop

Intro line.

## Product
A shop for plants.

## Decisions log
- 2026-01-01: no dark mode

## Colors
Primary teal for actions only.

## Typography
Inter 16px body.
`;

describe('summarizeBrief', () => {
  it('keeps the frontmatter, the intro and the visual sections first', () => {
    const brief = summarizeBrief('/p/DESIGN.md', BRIEF);
    assert.deepEqual(brief.sections, ['Product', 'Decisions log', 'Colors', 'Typography']);
    assert.ok(brief.summary.startsWith('---\ncolors:\n  primary: "#0f766e"\n---\n\n# DESIGN.md · Shop'));
    assert.ok(brief.summary.indexOf('## Colors') < brief.summary.indexOf('## Product'));
    assert.ok(brief.summary.indexOf('## Typography') < brief.summary.indexOf('## Decisions log'));
    assert.equal(brief.truncated, false);
  });

  it('caps the summary', () => {
    const long = `${BRIEF}\n## Components\n${'Button rules. '.repeat(400)}`;
    const brief = summarizeBrief('/p/DESIGN.md', long, 600);
    assert.ok(brief.summary.length <= 600);
    assert.equal(brief.truncated, true);
  });
});

describe('findDesignContext', () => {
  it('reads DESIGN.md and PRODUCT.md at the folder, either may be missing', async () => {
    const files: Record<string, string> = { [path.join('/p', 'DESIGN.md')]: BRIEF };
    const context = await findDesignContext('/p', async (file) => files[file]);
    assert.equal(context.design?.path, path.join('/p', 'DESIGN.md'));
    assert.equal(context.product, undefined);
    assert.match(briefLine(context), /Follow the project's design brief/);
    assert.match(briefLine({}), /no DESIGN\.md.*craft-setup.*impeccable init/);
  });
});

describe('skills', () => {
  it('finds a skill in the project folders first, then in the home folders', () => {
    const present = new Set([
      path.join('/home', '.agents/skills/craft/SKILL.md'),
      path.join('/p', '.opencode/skills/craft/SKILL.md')
    ]);
    const where = { home: '/home', exists: (file: string) => present.has(file) };
    assert.equal(
      findSkill('craft', { ...where, directory: '/p' }),
      path.join('/p', '.opencode/skills/craft/SKILL.md')
    );
    assert.equal(findSkill('craft', where), path.join('/home', '.agents/skills/craft/SKILL.md'));
    assert.equal(findSkill('impeccable', where), undefined);
  });

  it('parses a SKILL.md and puts its folder in the body', () => {
    const skill = parseSkill(
      '/s/x/SKILL.md',
      '---\nname: x\ndescription: "Use it"\n---\n\nSee {{SKILL_DIR}}/a.md\n'
    );
    assert.deepEqual(skill, {
      name: 'x',
      description: 'Use it',
      path: '/s/x/SKILL.md',
      content: 'See /s/x/a.md'
    });
    assert.throws(() => parseSkill('/s/SKILL.md', 'no frontmatter'));
    assert.throws(() => parseSkill('/s/SKILL.md', '---\nname: x\n---\n'), /description/);
  });

  it('ships a skill whose adapter link resolves to a file of the package', async () => {
    const skill = parseSkill(SKILL_FILE, await readFile(SKILL_FILE, 'utf8'));
    assert.equal(skill.name, SKILL_ID);
    const adapter = /\*\*([^*]+craft-adapter\.md)\*\*/.exec(skill.content)?.[1];
    assert.ok(adapter && path.isAbsolute(adapter));
    assert.match(await readFile(adapter, 'utf8'), /^# Adapter: canvas4agents/);
  });
});

describe('DesignCheck', () => {
  const lookup = {
    isExecutable: (file: string) => file === '/bin/detect',
    env: {},
    home: '/home',
    platform: 'linux' as const
  };

  it('checks artboards with the detector, keeps the results and reports them', async () => {
    const logs: string[] = [];
    let calls = 0;
    const check = new DesignCheck({
      lookup,
      log: (line) => logs.push(line),
      run: async (_detector, files) => {
        calls++;
        return {
          ok: true,
          findings: new Map([
            [
              files[1] as string,
              [
                { antipattern: 'small', name: 'Small text', severity: 'warning', line: 4 },
                { antipattern: 'small', name: 'Small text', severity: 'warning', line: 4 }
              ]
            ]
          ])
        };
      }
    });
    check.configure('/bin/detect');
    const results = await check.check('/p', [
      { key: 'f:a', name: 'a', html: '<p>a</p>' },
      { key: 'f:b', name: 'b', html: '<p>b</p>' }
    ]);
    assert.equal(calls, 1);
    assert.equal(results?.get('f:a')?.count, 0);
    assert.equal(results?.get('f:b')?.count, 1);
    assert.deepEqual(check.result('f:b')?.lines, ['[warning] Small text (small), line 4']);
    assert.deepEqual(logs, []);
  });

  it('runs nothing when off or not installed, and logs a failure once', async () => {
    const logs: string[] = [];
    const check = new DesignCheck({
      lookup,
      log: (line) => logs.push(line),
      run: async () => ({ ok: false, error: 'boom' })
    });
    check.configure('off');
    assert.equal(await check.check('/p', [{ key: 'k', name: 'n', html: '' }]), undefined);
    check.configure('auto');
    assert.equal(check.detector(), undefined);
    check.configure('/bin/detect');
    for (let i = 0; i < 2; i++)
      assert.equal(await check.check('/p', [{ key: 'k', name: 'n', html: '' }]), undefined);
    assert.deepEqual(logs, ['design check skipped: boom']);
    check.configure('/elsewhere');
    check.detector();
    assert.match(logs.at(-1) ?? '', /\/elsewhere is not an executable file/);
  });

  it('says which design skills a folder has, from its skill folders or the detector', () => {
    const check = new DesignCheck({
      lookup: { ...lookup, isExecutable: () => false },
      exists: (file) => file === path.join('/home', '.agents/skills/craft/SKILL.md')
    });
    assert.deepEqual(check.tools('/p'), { impeccable: false, craft: true });
  });
});
