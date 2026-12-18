import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  creatingLabel,
  type Draft,
  failureText,
  firstSlotLeft,
  fitCamera,
  parseDraft,
  slotCount,
  slotLefts,
  slotWidth
} from '../../studio/src/drafts.js';

const DRAFT: Draft = { call: 'c', canvas: 'k', state: 'writing', artboards: [], at: 1 };

describe('studio drafts', () => {
  it('parses draft events and drops what does not fit', () => {
    assert.equal(parseDraft({ ...DRAFT, state: 'other' }), undefined);
    assert.equal(parseDraft(null), undefined);
    assert.deepEqual(
      parseDraft({
        ...DRAFT,
        state: 'created',
        ids: ['a', 3],
        reason: 'nope',
        artboards: [{ name: 'A', width: 100, html: '<p>', done: true }, 'x', { html: 5 }]
      }),
      {
        ...DRAFT,
        state: 'created',
        ids: ['a'],
        artboards: [
          { name: 'A', html: '<p>', done: true },
          { html: '', done: false }
        ]
      }
    );
  });

  it('says what is being made once the input names it', () => {
    assert.equal(creatingLabel(DRAFT), 'Creating a new artboard');
    assert.equal(
      creatingLabel({ ...DRAFT, artboards: [{ html: '', done: false }] }),
      'Creating a new artboard'
    );
    assert.equal(
      creatingLabel({ ...DRAFT, artboards: [{ name: 'Home', html: '', done: false }] }),
      'Creating Home'
    );
    assert.equal(
      creatingLabel({ ...DRAFT, group: 'Hero', artboards: [{ name: 'Calm', html: '', done: false }] }),
      'Creating Hero'
    );
    assert.equal(
      failureText({ ...DRAFT, reason: 'interrupted' }),
      'The agent stopped before creating the artboard'
    );
    assert.equal(
      failureText({ ...DRAFT, group: 'Hero', reason: 'failed' }),
      'The agent could not create Hero'
    );
  });

  it('lays placeholders out where the canvas puts new artboards', () => {
    assert.equal(slotCount(DRAFT), 1);
    assert.equal(firstSlotLeft(undefined), 0);
    assert.equal(firstSlotLeft(1280), 1344);
    assert.deepEqual(
      slotLefts(1344, [slotWidth(480, 'desktop'), slotWidth(undefined, 'desktop')]),
      [1344, 1888]
    );
    assert.equal(slotWidth(480, 'mobile'), 390);
    // The fit of an empty canvas: at most 100%, centered, below the view bar and headers.
    assert.deepEqual(fitCamera(1600, 1280), { zoom: 1, x: 160, y: 92 });
    assert.deepEqual(fitCamera(704, 1280), { zoom: 0.5, x: 32, y: 92 });
  });
});
