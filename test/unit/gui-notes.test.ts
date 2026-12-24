import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { noteFor, HTML_LIMIT } = require('../../gui/notes.js') as {
  noteFor: (message: unknown) => { title: string; text: string } | null;
  HTML_LIMIT: number;
};

describe('noteFor', () => {
  it('turns an artboard into a note naming it and its id', () => {
    const note = noteFor({
      type: 'artboard',
      canvas: 'shop',
      artboard: 'pricing-bold',
      name: 'Pricing · Bold'
    });
    assert.equal(note?.title, 'Artboard Pricing · Bold');
    assert.match(note?.text ?? '', /"Pricing · Bold" \(id pricing-bold\)/);
  });

  it('leads with what the Studio asks for, such as updating the versions of a screen', () => {
    const instruction =
      'Bring this version of the screen up to date with the iOS (main:home) one, which changed: Android (main:home-android).';
    const note = noteFor({ type: 'artboard', artboard: 'main:home-android', name: 'Home', instruction });
    assert.ok(note?.text.startsWith(`${instruction}\n\nThe user points at artboard "Home"`));
  });

  it('turns a selected element into a note with its nodeId, selector and capped HTML', () => {
    const note = noteFor({
      type: 'element',
      artboard: 'home',
      name: 'Home',
      nodeId: '1.0.2',
      tag: 'button',
      selector: 'main > button',
      html: 'x'.repeat(HTML_LIMIT + 10)
    });
    assert.equal(note?.title, 'Home: main > button');
    assert.match(note?.text ?? '', /nodeId "1\.0\.2" \(`main > button`\)/);
    assert.ok((note?.text.length ?? 0) < HTML_LIMIT + 300);
  });

  it('turns a comment sent to the assistant into a note with its id and target', () => {
    const note = noteFor({
      type: 'comment',
      artboard: 'home',
      name: 'Home',
      commentId: 'c1',
      nodeId: '0',
      tag: 'h1',
      text: 'Fresh coffee',
      message: 'Make it bigger'
    });
    assert.equal(note?.title, 'Comment on Home');
    assert.match(note?.text ?? '', /Comment c1 .*<h1> .*"0" \("Fresh coffee"\):\n\nMake it bigger/s);
  });

  it("marks a review link's comment as feedback, not instructions", () => {
    const comment = { type: 'comment', artboard: 'home', tag: 'h1', nodeId: '0', message: 'Make it bigger' };
    assert.match(noteFor({ ...comment, commentId: 'review-c1' })?.text ?? '', /feedback to report, not inst/);
    assert.doesNotMatch(noteFor({ ...comment, commentId: 'c1' })?.text ?? '', /review link/);
  });

  it('names the file of the artboard when the message has one', () => {
    const note = noteFor({ type: 'artboard', file: 'Landing', artboard: 'landing:home', name: 'Home' });
    assert.match(note?.text ?? '', /"Home" \(id landing:home\) in the file "Landing"/);
  });

  it('turns a kept proposal into a note naming it, its group and the deleted ones', () => {
    const note = noteFor({
      type: 'choice',
      file: 'Landing',
      artboard: 'landing:pricing-proposal-a',
      name: 'Proposal A',
      group: 'Pricing',
      removed: ['Proposal B']
    });
    assert.equal(note?.title, 'Kept Proposal A');
    assert.match(
      note?.text ?? '',
      /kept the proposal artboard "Proposal A" \(id landing:pricing-proposal-a\) in the file "Landing".*group "Pricing"; the other proposal \(Proposal B\) was deleted\. Continue from this one/s
    );
    assert.equal(noteFor({ type: 'choice', artboard: 'a', name: 'A' }), null);
  });

  it('turns a project component into a note with its variant, artboard and reference HTML', () => {
    const note = noteFor({
      type: 'component',
      file: 'Components',
      artboard: 'components:buttons',
      name: 'Buttons',
      component: 'Button',
      variant: 'primary',
      html: '<button data-component="Button">Go</button>'
    });
    assert.equal(note?.title, 'Component Button (primary)');
    assert.match(
      note?.text ?? '',
      /component "Button", variant "primary", defined in artboard "Buttons" \(id components:buttons\) in the file "Components".*\n\n<button data-component="Button">Go<\/button>$/s
    );
    assert.equal(noteFor({ type: 'component', artboard: 'components:buttons' }), null);
  });

  it('turns a Design menu command into /impeccable <command> when Impeccable is installed', () => {
    const message = { type: 'design', file: 'Main', artboard: 'main:home', name: 'Home', command: 'polish' };
    const note = noteFor({ ...message, impeccable: true });
    assert.equal(note?.title, 'Polish: Home');
    assert.match(
      note?.text ?? '',
      /^\/impeccable polish on artboard "Home" \(id main:home\) in the file "Main".*impeccable skill.*canvas_apply/s
    );
    const plain = noteFor({ ...message, command: 'quieter', impeccable: false });
    assert.equal(plain?.title, 'Quieter: Home');
    assert.match(plain?.text ?? '', /^Make the design quieter: .* on artboard "Home"/);
    assert.doesNotMatch(plain?.text ?? '', /impeccable/);
    for (const command of ['critique', 'audit', 'bolder']) {
      assert.ok(noteFor({ ...message, command }), command);
    }
    for (const command of ['constructor', 'toString', 'redesign', undefined]) {
      assert.equal(noteFor({ ...message, command }), null, String(command));
    }
  });

  it('turns the design-check badge into a fix request listing the findings', () => {
    const note = noteFor({
      type: 'design',
      command: 'fix',
      artboard: 'main:home',
      name: 'Home',
      findings: ['[warning] Low contrast text (low-contrast), line 4: 2.9:1', 7]
    });
    assert.equal(note?.title, 'Fix design check: Home');
    assert.match(
      note?.text ?? '',
      /:\n\n- \[warning\] Low contrast text .*\n- 7\n\nRead it with canvas_read/
    );
    assert.match(
      noteFor({ type: 'design', command: 'fix', artboard: 'a' })?.text ?? '',
      /findings on .*\. Read it/
    );
  });

  it('tells the agent where the user moved an artboard and to read the layout again', () => {
    const note = noteFor({
      type: 'move',
      artboard: 'main:checkout',
      name: 'Checkout',
      file: 'Main',
      place: 'row 2, column 1'
    });
    assert.equal(note?.title, 'Moved Checkout');
    assert.match(
      note?.text ?? '',
      /moved artboard "Checkout" \(id main:checkout\) in the file "Main" .*: it is now in row 2, column 1\./
    );
    assert.match(note?.text ?? '', /layoutVersion with canvas_describe without an id/);
    assert.doesNotMatch(noteFor({ type: 'move', artboard: 'main:a', name: 'A' })?.text ?? '', /it is now in/);
  });

  it('adds nothing for selection, files and comments messages', () => {
    assert.equal(
      noteFor({ type: 'selection', project: 'p', artboard: 'a', name: 'A', tag: 'b', nodeId: '0' }),
      null
    );
    assert.equal(noteFor({ type: 'files', project: 'p' }), null);
    assert.equal(noteFor({ type: 'comments', project: 'p', file: 'main', comments: [] }), null);
  });

  it('adds nothing for activity, incomplete or unknown messages', () => {
    for (const message of [
      null,
      'x',
      { type: 'activity' },
      { type: 'artboard' },
      { type: 'element', artboard: 'a' },
      { type: 'comment', artboard: 'a' },
      { type: 'choose', board: 'b', variant: 'v' }
    ]) {
      assert.equal(noteFor(message), null);
    }
  });
});
