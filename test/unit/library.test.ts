import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describe as outline } from 'canvas4agents/agent';
import {
  hiddenToolbarCss,
  KIND_ATTRIBUTE,
  LIBRARY,
  LIBRARY_GROUPS,
  MAX_INSERT_HTML,
  searchLibrary,
  TOOLBAR_KINDS
} from '../../studio/src/library.js';

const VOID = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect']);

/** Open tags left without their end tag, in order (void and self-closing tags excepted). */
function unclosed(html: string) {
  const stack: string[] = [];
  for (const [, slash, name, selfClosing] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
    const tag = (name as string).toLowerCase();
    if (slash) {
      assert.equal(stack.pop(), tag, `</${tag}> closes another element`);
    } else if (!selfClosing && !VOID.has(tag)) {
      stack.push(tag);
    }
  }
  return stack;
}

describe('LIBRARY', () => {
  it('covers every group with unique kinds and labels', () => {
    assert.deepEqual([...new Set(LIBRARY.map((item) => item.group))], [...LIBRARY_GROUPS]);
    assert.equal(new Set(LIBRARY.map((item) => item.kind)).size, LIBRARY.length);
    assert.equal(new Set(LIBRARY.map((item) => item.label)).size, LIBRARY.length);
    for (const kind of TOOLBAR_KINDS)
      assert.ok(
        LIBRARY.some((item) => item.kind === kind),
        kind
      );
  });

  for (const item of LIBRARY) {
    it(`${item.kind} is one small element the agent can read`, () => {
      assert.match(item.kind, /^[a-z0-9-]+$/);
      assert.ok(item.html.length <= MAX_INSERT_HTML, `${item.html.length} characters`);
      assert.deepEqual(unclosed(item.html), []);

      const described = outline(`<!doctype html><html><body>${item.html}</body></html>`);
      assert.equal(described.nodes.length, 1, 'one root element');
      const root = described.nodes[0];
      assert.equal(root?.attributes?.[KIND_ATTRIBUTE], item.kind);
      assert.match(described.text, new RegExp(`${KIND_ATTRIBUTE}="?${item.kind}`));
    });

    it(`${item.kind} loads nothing from outside the page`, () => {
      const links = [...item.html.matchAll(/\b(?:src|href)="([^"]*)"/g)].map((match) => match[1] ?? '');
      for (const link of links) assert.match(link, /^(#|data:image\/svg\+xml,)/);
      const urls = item.html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '').match(/\b[a-z]+:\/\//gi);
      assert.equal(urls, null);
      assert.doesNotMatch(item.html, /<(script|style|iframe|link)\b|\son[a-z]+=/i);
      assert.doesNotMatch(item.html, /data-c4a-node|font-family/);
    });
  }

  it('sends text and images to their editor after inserting', () => {
    const after = (kind: string) => LIBRARY.find((item) => item.kind === kind)?.after;
    assert.equal(after('heading-1'), 'text');
    assert.equal(after('image'), 'image');
    assert.equal(after('avatar'), 'image');
    assert.equal(after('hero'), undefined);
    for (const item of LIBRARY.filter((entry) => entry.group === 'Page blocks')) {
      assert.equal(item.placement, 'section', item.kind);
    }
  });
});

describe('searchLibrary', () => {
  it('matches every word against label, group and keywords', () => {
    assert.deepEqual(
      searchLibrary('grid 3').map((item) => item.kind),
      ['grid-3']
    );
    assert.ok(searchLibrary('post-it').some((item) => item.kind === 'sticky-note'));
    assert.ok(searchLibrary('PAGE BLOCKS').every((item) => item.group === 'Page blocks'));
    assert.equal(searchLibrary('  ').length, LIBRARY.length);
    assert.deepEqual(searchLibrary('nothing like this'), []);
  });
});

describe('hiddenToolbarCss', () => {
  it('hides the insert buttons outside the toolbar by their label', () => {
    const css = hiddenToolbarCss(LIBRARY, TOOLBAR_KINDS);
    assert.match(css, /\[aria-label="Hero"\]/);
    assert.match(css, /\[draggable="true"\]/);
    for (const kind of TOOLBAR_KINDS) {
      const label = LIBRARY.find((item) => item.kind === kind)?.label;
      assert.doesNotMatch(css, new RegExp(`\\[aria-label="${label}"\\]`));
    }
    assert.equal(hiddenToolbarCss(LIBRARY.slice(0, 1), [LIBRARY[0]?.kind ?? '']), '');
  });
});
