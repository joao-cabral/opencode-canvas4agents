import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { noteFor, HTML_LIMIT } = require('../../gui/notes.js') as {
  noteFor: (message: unknown) => { title: string; text: string } | null;
  HTML_LIMIT: number;
};

describe('noteFor', () => {
  it('turns a choice into a note naming the board and variation', () => {
    const note = noteFor({ type: 'choose', board: 'hero-1', variant: 'bold' });
    assert.equal(note?.title, 'Use variation bold');
    assert.match(note?.text ?? '', /board hero-1.*"bold"/);
  });

  it('turns a selected element into a note with its selector and capped HTML', () => {
    const note = noteFor({
      type: 'element',
      board: 'hero-1',
      variant: 'bold',
      selector: 'main > button',
      html: 'x'.repeat(HTML_LIMIT + 10)
    });
    assert.equal(note?.title, 'bold: main > button');
    assert.ok((note?.text.length ?? 0) < HTML_LIMIT + 200);
  });

  it('adds nothing for incomplete or unknown messages', () => {
    for (const message of [
      null,
      'x',
      { type: 'choose' },
      { type: 'element', board: 'a', variant: 'b' },
      { type: 'ping' }
    ]) {
      assert.equal(noteFor(message), null);
    }
  });
});
