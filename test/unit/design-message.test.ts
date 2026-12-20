// The Studio's design messages as the window's notes take them (studio/src/design-message.ts,
// then gui/notes.js).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { type DesignFinding, findingGroupLines } from 'canvas4agents/agent/findings';
import { designNote } from '../../studio/src/design-message.js';

const { noteFor } = createRequire(import.meta.url)('../../gui/notes.js');

const base = {
  type: 'design' as const,
  project: '0123456789ab',
  file: 'Main',
  artboard: 'main:home',
  name: 'Home'
};

describe('design messages', () => {
  it('ask for /impeccable <command> only when the project has the skill', () => {
    assert.match(noteFor(designNote({ ...base, command: 'polish' }, true)).text, /^\/impeccable polish on/);
    assert.match(noteFor(designNote({ ...base, command: 'polish' }, false)).text, /^Do a final quality pass/);
  });

  it("list the core's lines grouped by rule, all of them (at most 9), without a second dash", () => {
    const findings: DesignFinding[] = Array.from({ length: 10 }, (_, rule) =>
      Array.from({ length: rule === 0 ? 3 : 1 }, (_, index) => ({
        file: 'main',
        artboard: 'home',
        rule: `rule-${rule}`,
        severity: 'warning' as const,
        message: `Problem ${rule}`,
        nodeId: `0.${index}`,
        ...(index === 0 && rule === 1 ? { approximate: true } : {})
      }))
    ).flat();
    const lines = findingGroupLines(findings);
    assert.equal(lines.length, 9);
    const note = noteFor(designNote({ ...base, command: 'fix', findings, lines }, false));
    assert.equal(note.title, 'Fix design check: Home');
    const listed = note.text.split('\n').filter((line: string) => line.startsWith('- '));
    assert.deepEqual(listed, lines);
    assert.match(note.text, /- warning rule-0 ×3: Problem 0 \(first element 0\.0\)\n/);
    assert.match(note.text, /- warning rule-1: Problem 1 \(around element 0\.0\)\n/);
    assert.match(note.text, /- …and 2 more rules \(2 findings\)\n/);
  });
});
