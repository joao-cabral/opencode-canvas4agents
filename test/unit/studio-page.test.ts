// The page's own logic around the core Studio: the panel's prefix and the zoom key dedupe.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { copyThrough } from '../../studio/src/clipboard.js';
import { chord, handledKeys, SAME_KEY_MS, zoomClaims } from '../../studio/src/keys.js';
import { panelBase } from '../../studio/src/panel.js';

describe('panelBase', () => {
  it("prefixes the API with a panel's token, and with nothing elsewhere", () => {
    assert.equal(panelBase('/p/AbCdEfGhIjKlMnOpQrStUvWx/'), '/p/AbCdEfGhIjKlMnOpQrStUvWx');
    assert.equal(panelBase('/p/AbCdEfGhIjKlMnOpQrStUvWx'), '/p/AbCdEfGhIjKlMnOpQrStUvWx');
    assert.equal(panelBase('/'), '');
    assert.equal(panelBase('/p/short/'), '');
    assert.equal(panelBase('/p/AbCdEfGhIjKlMnOp..rStUvWx/'), '');
  });
});

describe('zoom keys', () => {
  it('zoom the canvas once when the page zoom step and the window message both come', () => {
    const claim = zoomClaims();
    assert.equal(claim('page', 1000), true);
    assert.equal(claim('message', 1000 + SAME_KEY_MS - 1), false);
    assert.equal(claim('message', 1000 + SAME_KEY_MS + 1), true);
    assert.equal(claim('page', 1000 + SAME_KEY_MS + 2), false);
    // The same source repeating (a key held down) always zooms.
    assert.equal(claim('message', 1000 + SAME_KEY_MS + 3), true);
  });

  it('drop the window message of a key the page handled itself', () => {
    const keys = handledKeys();
    const event = { metaKey: true, ctrlKey: false, shiftKey: false, code: 'Equal' };
    keys.handled(chord(event), 50);
    assert.equal(keys.seen('zoom', 'in', 50 + SAME_KEY_MS - 1), true);
    assert.equal(keys.seen('zoom', 'in', 50 + SAME_KEY_MS + 1), false);
    assert.equal(keys.seen('zoom', 'out', 60), false);
    assert.equal(keys.seen('zoom', undefined, 60), false);
    keys.handled(chord({ metaKey: false, ctrlKey: false, shiftKey: true, code: 'Digit2' }), 100);
    assert.equal(keys.seen('view', 'toggle', 200), true);
  });
});

describe('copyThrough', () => {
  const refuse = async () => {
    throw new Error('denied');
  };

  it('asks the window to copy only when the page cannot', async () => {
    const sent: unknown[] = [];
    const send = () => (payload: unknown) => {
      sent.push(payload);
    };
    await copyThrough(async () => {}, send)('a');
    assert.deepEqual(sent, []);
    await copyThrough(refuse, send)('b');
    await copyThrough(undefined, send)('c');
    assert.deepEqual(sent, [
      { type: 'copy', text: 'b' },
      { type: 'copy', text: 'c' }
    ]);
  });

  it('fails without the window, so the Studio says the text was not copied', async () => {
    await assert.rejects(copyThrough(refuse, () => undefined)('a'), /denied/);
  });
});
