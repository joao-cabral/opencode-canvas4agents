import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

type Index = { key: string; busy: boolean } & Record<string, unknown>;
type Selection = Record<string, string>;
type Item = { id: string; label: string; description: string; text: string; note: string };

const require = createRequire(import.meta.url);
const mentions = require('../../gui/mentions.js') as {
  MENTION_LIMIT: number;
  PROVISIONAL_SECONDS: number;
  parseIndex: (output: unknown) => Index | null;
  selectionOf: (message: unknown) => Selection | null;
  mentionItems: (index: Index | null, selection: Selection | null, text: string, limit?: number) => Item[];
  pickerOptions: (index: Index | null) => { value: string; label: string; group: string }[];
  noteForPick: (index: Index | null, value: string) => { title: string; text: string } | null;
  busyOf: (index: Index | null, submittedAt: number | undefined, now: number) => boolean;
  pillText: (index: Index | null, selection: Selection | null, busy: boolean) => string | null;
};

const index = mentions.parseIndex({
  key: 'abcdefabcdef',
  name: 'shop',
  directory: '/work/shop',
  file: 'landing',
  files: [
    { slug: 'main', name: 'Main', count: 1 },
    { slug: 'landing', name: 'Landing', count: 2 },
    { slug: 'components', name: 'Components', count: 1 }
  ],
  artboards: [
    { id: 'main:home', name: 'Home', file: 'main' },
    { id: 'landing:hero-a', name: 'Hero A', file: 'landing', group: 'Hero' },
    { id: 'landing:pricing', name: 'Pricing', file: 'landing' },
    { id: 'components:buttons', name: 'Buttons', file: 'components' }
  ],
  components: [
    { name: 'Button', variant: 'primary', artboard: 'components:buttons', html: '<button>Go</button>' }
  ],
  busy: false
});

const selection = mentions.selectionOf({
  type: 'selection',
  project: 'abcdefabcdef',
  canvas: 'shop',
  file: 'Landing',
  artboard: 'landing:pricing',
  name: 'Pricing',
  nodeId: '1.0.2',
  tag: 'button',
  selector: 'main > button',
  html: '<button>Buy</button>'
});

describe('parseIndex', () => {
  it('keeps a well-formed index and refuses anything else', () => {
    assert.equal(index?.key, 'abcdefabcdef');
    assert.equal(mentions.parseIndex(undefined), null);
    assert.equal(mentions.parseIndex({ files: [] }), null);
    const sparse = mentions.parseIndex({ key: 'k', artboards: [null, { name: 'no id' }] });
    assert.deepEqual(sparse?.artboards, []);
  });
});

describe('selectionOf', () => {
  it('keeps a selected element and forgets a cleared or broken selection', () => {
    assert.equal(selection?.tag, 'button');
    assert.equal(mentions.selectionOf({ type: 'selection', project: 'p', artboard: null }), null);
    assert.equal(
      mentions.selectionOf({ type: 'element', project: 'p', artboard: 'a', tag: 'b', nodeId: '0' }),
      null
    );
  });
});

describe('mentionItems', () => {
  it('lists the selection, the shown file first, other files, then components', () => {
    const items = mentions.mentionItems(index, selection, '');
    assert.deepEqual(
      items.map((item) => item.label),
      ['Selection: <button> in Pricing', 'Hero A', 'Pricing', 'Home', 'Buttons', 'Button · primary']
    );
    assert.equal(items[1]?.description, 'Artboard in Landing');
    assert.equal(items[1]?.text, '@Hero A');
  });

  it('attaches the same notes the Studio sends: element, artboard, component', () => {
    const [chosen, artboard] = mentions.mentionItems(index, selection, '');
    assert.match(chosen?.note ?? '', /nodeId "1\.0\.2" \(`main > button`\).*<button>Buy<\/button>/s);
    assert.match(artboard?.note ?? '', /"Hero A" \(id landing:hero-a\) in the file "Landing"/);
    const [component] = mentions.mentionItems(index, null, 'button primary');
    assert.match(
      component?.note ?? '',
      /component "Button", variant "primary".*"Buttons" \(id components:buttons\).*<button>Go<\/button>/s
    );
  });

  it('matches every word, ignoring an @ and the canvas: prefix', () => {
    assert.deepEqual(
      mentions.mentionItems(index, null, 'canvas:pri').map((item) => item.label),
      ['Pricing', 'Button · primary']
    );
    assert.deepEqual(
      mentions.mentionItems(index, null, '@home main').map((item) => item.id),
      ['artboard:main:home']
    );
    assert.deepEqual(mentions.mentionItems(index, null, 'nothing like it'), []);
  });

  it('leaves out a selection of another canvas, and caps the list', () => {
    const other = { ...selection, project: 'ffffffffffff' } as Selection;
    assert.ok(!mentions.mentionItems(index, other, '').some((item) => item.id === 'selection'));
    assert.equal(mentions.mentionItems(index, null, '', 2).length, 2);
    assert.deepEqual(mentions.mentionItems(null, selection, ''), []);
  });
});

describe('the artboard picker', () => {
  it('groups artboards by file, without the selection, and finds the note of a pick', () => {
    const options = mentions.pickerOptions(index);
    assert.deepEqual(
      options.map((option) => [option.group, option.label]),
      [
        ['Landing', 'Hero A'],
        ['Landing', 'Pricing'],
        ['Main', 'Home'],
        ['Components', 'Buttons'],
        ['Components', 'Button · primary']
      ]
    );
    assert.equal(mentions.noteForPick(index, 'artboard:main:home')?.title, 'Artboard Home');
    assert.equal(mentions.noteForPick(index, 'missing'), null);
  });
});

describe('the pill above the chat', () => {
  it('names the file and the selection, or the agent working', () => {
    assert.equal(mentions.pillText(index, null, false), 'Canvas · Landing');
    assert.equal(mentions.pillText(index, selection, false), 'Canvas · Landing · 1 selected');
    assert.equal(mentions.pillText(index, selection, true), 'Canvas · Landing · Agent working');
  });

  it('hides without artboards', () => {
    const empty = mentions.parseIndex({
      key: 'k',
      file: 'main',
      files: [{ slug: 'main', name: 'Main', count: 0 }]
    });
    assert.equal(mentions.pillText(empty, null, true), null);
    assert.equal(mentions.pillText(null, null, false), null);
  });

  it('shows the agent working while the server says so or shortly after a prompt', () => {
    const busy = { ...index, busy: true } as Index;
    assert.equal(mentions.busyOf(busy, undefined, 0), true);
    assert.equal(mentions.busyOf(index, 1000, 2000), true);
    assert.equal(mentions.busyOf(index, 1000, 1000 + mentions.PROVISIONAL_SECONDS * 1000), false);
    assert.equal(mentions.busyOf(index, undefined, 0), false);
  });
});
