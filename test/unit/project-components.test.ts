import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hiddenToolbarCss, LIBRARY, TOOLBAR_KINDS } from '../../studio/src/library.js';
import { INSERT_LIMIT, projectItems } from '../../studio/src/project-components.js';

describe('projectItems', () => {
  const items = projectItems([
    {
      name: 'Button',
      variants: [
        { variant: 'primary', artboard: 'buttons', html: '<button data-component="Button">Go</button>' },
        { variant: 'default', artboard: 'buttons', html: '<button data-component="Button">Plain</button>' }
      ]
    },
    {
      name: 'SiteHeader',
      variants: [
        { variant: 'default', artboard: 'layout', html: '<header data-component="SiteHeader">x</header>' }
      ]
    },
    {
      name: 'Huge',
      variants: [
        {
          variant: 'default',
          artboard: 'big',
          html: `<div data-component="Huge">${'x'.repeat(INSERT_LIMIT)}</div>`
        }
      ]
    }
  ]);

  it('makes one insertable item per variant with a unique kind and label', () => {
    assert.deepEqual(
      items.map((item) => [item.kind, item.label, item.group]),
      [
        ['project-button-primary', 'Button · primary (project)', 'Project'],
        ['project-button-default', 'Button (project)', 'Project'],
        ['project-site-header-default', 'SiteHeader (project)', 'Project'],
        ['project-huge-default', 'Huge (project)', 'Project']
      ]
    );
    for (const item of items) assert.match(item.kind, /^[a-z0-9-]+$/);
  });

  it('places page parts between sections and marks what is past the insert limit', () => {
    assert.deepEqual(
      items.map((item) => [item.placement, item.tooLarge]),
      [
        ['element', false],
        ['element', false],
        ['section', false],
        ['element', true]
      ]
    );
  });

  it('hides them from the bottom toolbar without hiding the library button of the same name', () => {
    const css = hiddenToolbarCss([...LIBRARY, ...items], TOOLBAR_KINDS);
    assert.match(css, /\[aria-label="Button \(project\)"\]/);
    assert.doesNotMatch(css, /\[aria-label="Button"\]/);
  });
});
