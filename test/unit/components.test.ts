import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addedHtml,
  componentName,
  extractComponents,
  type ProjectComponent,
  reuseWarnings
} from '../../src/components.js';

const BUTTONS = `<!doctype html><html><body>
<h1>Buttons</h1>
<div class="row">
  <button data-component="Button" data-variant="primary" class="btn btn-primary" style="padding:8px">Save</button>
  <button data-component="Button" data-variant="secondary" class="btn">Cancel</button>
  <button data-component="Button" data-variant="primary" class="btn">Duplicate primary</button>
  <section data-component="hero">A wireframe, not a project component</section>
</div>
</body></html>`;

const CARDS = `<main><article data-component="PricingCard" class="card"><h3>Pro</h3><button data-component="Button" data-variant="primary" class="btn btn-primary">Buy</button></article>
<div data-component="Badge"><span>New</span></div></main>`;

describe('componentName', () => {
  it('takes names that start with an uppercase letter, not wireframe kinds', () => {
    assert.equal(componentName(' Button '), 'Button');
    assert.equal(componentName('PricingCard'), 'PricingCard');
    for (const value of ['hero', 'sticky-note', '', undefined, '1Button', 'Bad name'])
      assert.equal(componentName(value), undefined, String(value));
  });
});

describe('extractComponents', () => {
  const components = extractComponents([
    { id: 'buttons', html: BUTTONS },
    { id: 'cards', html: CARDS }
  ]);

  it('lists each name with its variants in order, the first element of each as the reference', () => {
    assert.deepEqual(
      components.map((component) => [component.name, component.variants.map((variant) => variant.variant)]),
      [
        ['Button', ['primary', 'secondary']],
        ['PricingCard', ['default']],
        ['Badge', ['default']]
      ]
    );
    const primary = components[0]?.variants[0];
    assert.equal(primary?.artboard, 'buttons');
    assert.equal(
      primary?.html,
      '<button data-component="Button" data-variant="primary" class="btn btn-primary" style="padding:8px">Save</button>'
    );
  });

  it('keeps nested components and the source exactly as written', () => {
    const card = components.find((component) => component.name === 'PricingCard')?.variants[0];
    assert.match(card?.html ?? '', /^<article data-component="PricingCard" class="card">.*<\/article>$/s);
    assert.match(card?.html ?? '', /data-component="Button"/);
    assert.equal(
      components.find((component) => component.name === 'Badge')?.variants[0]?.html,
      '<div data-component="Badge"><span>New</span></div>'
    );
  });

  it('finds nothing without marks', () => {
    assert.deepEqual(extractComponents([{ id: 'a', html: '<button class="btn">x</button>' }]), []);
  });
});

describe('reuseWarnings', () => {
  const components: ProjectComponent[] = extractComponents([
    { id: 'buttons', html: BUTTONS },
    { id: 'cards', html: CARDS }
  ]);

  it('flags styled look-alikes that do not reuse the component', () => {
    const warnings = reuseWarnings(
      '<main><button style="background:blue">Go</button><button class="x">Two</button><a class="btn">Link</a></main>',
      components
    );
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0] ?? '',
      /^3 elements \(<button>…\) look like the project component Button but do not/
    );
    assert.match(warnings[0] ?? '', /data-component="Button"/);
  });

  it('flags a class that names the component, and one shared with its reference', () => {
    const warnings = reuseWarnings(
      '<div class="pricing-card-pro">x</div><div class="card">y</div><span class="badge">z</span>',
      components
    );
    assert.deepEqual(
      warnings.map((line) => /component (\w+)/.exec(line)?.[1]),
      ['PricingCard', 'Badge']
    );
  });

  it('accepts reused components, their insides, and plain elements', () => {
    assert.deepEqual(
      reuseWarnings(
        '<article data-component="PricingCard" class="card"><button class="btn">Buy</button></article><button>Plain</button><p class="lead">Text</p>',
        components
      ),
      []
    );
    assert.deepEqual(reuseWarnings('<button class="btn">x</button>', []), []);
  });
});

describe('addedHtml', () => {
  it('joins the HTML that operations add, not text, CSS or attributes', () => {
    assert.equal(
      addedHtml([
        { op: 'append', content: '<button>a</button>' },
        { op: 'setText', content: '<button>not html</button>' },
        { op: 'appendCss', content: 'button{}' },
        { op: 'setAttributes' },
        { op: 'replace', content: '<p>b</p>' }
      ]),
      '<button>a</button>\n<p>b</p>'
    );
  });
});
