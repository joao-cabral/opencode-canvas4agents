import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canvasEvent } from '../../src/overview.js';

describe('canvasEvent', () => {
  const project = { key: '0123456789ab', name: 'shop', directory: '/work/shop' };

  it('names the session whose agent asked, and its folder', () => {
    assert.deepEqual(canvasEvent(project, 'http://s/?canvas=0123456789ab', [{ id: 'home' }], 'ses_a'), {
      key: '0123456789ab',
      name: 'shop',
      url: 'http://s/?canvas=0123456789ab',
      artboards: ['home'],
      sessionID: 'ses_a',
      directory: '/work/shop'
    });
  });

  it('leaves both out without a session', () => {
    const event = canvasEvent(project, 'u', []);
    assert.equal('sessionID' in event, false);
    assert.equal('directory' in event, false);
  });
});
