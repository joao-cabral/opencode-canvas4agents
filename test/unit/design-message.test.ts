// The Studio's design messages as the window's notes take them (studio/src/design-message.ts,
// then gui/notes.js).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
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

  it('list the findings to fix as lines, with the element they are on or near', () => {
    const note = noteFor(
      designNote(
        {
          ...base,
          command: 'fix',
          findings: [
            {
              file: 'main',
              artboard: 'home',
              rule: 'small-text',
              severity: 'warning',
              message: 'Small text: 9px',
              nodeId: '0.1',
              line: 4
            },
            {
              file: 'main',
              artboard: 'home',
              rule: 'flat',
              severity: 'info',
              message: 'Flat',
              nodeId: '0.2',
              approximate: true
            }
          ]
        },
        false
      )
    );
    assert.equal(note.title, 'Fix design check: Home');
    assert.match(
      note.text,
      /- \[warning\] small-text: Small text: 9px \(element 0\.1, line 4\)\n- \[info\] flat: Flat \(around element 0\.2\)\n/
    );
  });
});
