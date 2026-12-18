import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatKeys, placeTooltip, tooltipContent } from '../../studio/src/tooltip-text.js';

describe('tooltipContent', () => {
  it('prefers data-tooltip and its keys over the title', () => {
    assert.deepEqual(tooltipContent({ tooltip: 'Undo', keys: '⌘Z', title: 'Other' }), {
      text: 'Undo',
      keys: '⌘Z'
    });
  });

  it('splits the shortcut canvas4agents writes at the end of its labels', () => {
    assert.deepEqual(tooltipContent({ title: 'Undo (⌘Z)' }), { text: 'Undo', keys: '⌘Z' });
    assert.deepEqual(tooltipContent({ title: 'Select (V)' }), { text: 'Select', keys: 'V' });
    assert.deepEqual(tooltipContent({ title: 'Hand (H, or hold Space)' }), {
      text: 'Hand',
      keys: 'H, or hold Space'
    });
    assert.deepEqual(tooltipContent({ title: 'Back to the canvas (Esc)' }), {
      text: 'Back to the canvas',
      keys: 'Esc'
    });
  });

  it('keeps words in parentheses that are not a shortcut', () => {
    assert.deepEqual(tooltipContent({ title: 'Button (primary action)' }), {
      text: 'Button (primary action)'
    });
    assert.deepEqual(tooltipContent({ title: 'Drag to move (hold ⌥/Alt for free position)' }), {
      text: 'Drag to move (hold ⌥/Alt for free position)'
    });
  });

  it('uses the aria-label only for an element without text of its own', () => {
    assert.deepEqual(tooltipContent({ ariaLabel: 'Export HTML' }), { text: 'Export HTML' });
    assert.equal(tooltipContent({ ariaLabel: 'Chat', hasText: true }), undefined);
    assert.equal(tooltipContent({}), undefined);
  });
});

describe('formatKeys', () => {
  it('keeps Mac symbols on a Mac and spells them out elsewhere', () => {
    assert.equal(formatKeys('⇧⌘Z', true), '⇧⌘Z');
    assert.equal(formatKeys('⇧⌘Z', false), 'Ctrl+Shift+Z');
    assert.equal(formatKeys('⌘Z', false), 'Ctrl+Z');
    assert.equal(formatKeys('⇧2', false), 'Shift+2');
    assert.equal(formatKeys('V', false), 'V');
  });
});

describe('placeTooltip', () => {
  const view = { width: 800, height: 600 };
  const size = { width: 100, height: 24 };

  it('goes above an element with room above, centered', () => {
    const place = placeTooltip({ left: 300, top: 550, width: 28, height: 28 }, size, view);
    assert.deepEqual(place, { left: 264, top: 520, side: 'top' });
  });

  it('goes below an element at the top of the window', () => {
    const place = placeTooltip({ left: 300, top: 15, width: 28, height: 28 }, size, view);
    assert.equal(place.side, 'bottom');
    assert.equal(place.top, 49);
  });

  it('stays inside the window', () => {
    assert.equal(placeTooltip({ left: 2, top: 300, width: 20, height: 20 }, size, view).left, 4);
    assert.equal(placeTooltip({ left: 790, top: 300, width: 20, height: 20 }, size, view).left, 696);
  });
});
