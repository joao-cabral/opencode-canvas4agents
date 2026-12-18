// The project's components (src/components.ts, from the "Components" canvas file) as items of the
// Insert panel's "Project" group. DOM-free, so unit tests can load it.
import type { LibraryItem } from './library.js';

/** A project component as the server lists it (src/components.ts). */
export type ComponentVariant = { variant: string; artboard: string; html: string };
export type ProjectComponent = { name: string; variants: ComponentVariant[] };

/** The bridge refuses larger inserts (canvas4agents `insert` command); the server says the same. */
export const INSERT_LIMIT = 4000;

export type ProjectItem = LibraryItem & {
  name: string;
  variant: string;
  /** Characters of the reference HTML. */
  size: number;
  /** Past the insert limit: shown, but cannot be inserted. */
  tooLarge: boolean;
  /** The artboard of the Components file it comes from. */
  artboard: string;
};

/** Root tags that go between a page's sections rather than inside one. */
const SECTION_TAGS = new Set(['section', 'header', 'footer', 'nav', 'main', 'aside']);

const part = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'x';

/** One item per component variant, in the order the server listed them. */
export function projectItems(components: readonly ProjectComponent[], limit = INSERT_LIMIT): ProjectItem[] {
  const kinds = new Set<string>();
  return components.flatMap((component) =>
    component.variants.map((variant) => {
      const base = `project-${part(component.name)}-${part(variant.variant)}`;
      let kind = base;
      for (let count = 2; kinds.has(kind); count++) kind = `${base}-${count}`;
      kinds.add(kind);
      const tag = /^<\s*([a-zA-Z][\w-]*)/.exec(variant.html)?.[1]?.toLowerCase() ?? '';
      const shown = variant.variant === 'default' ? component.name : `${component.name} · ${variant.variant}`;
      return {
        kind,
        // Unique among the toolbar's labels: the toolbar hides insert buttons by label.
        label: `${shown} (project)`,
        group: 'Project' as const,
        keywords: `${component.name} ${variant.variant} project component`,
        html: variant.html,
        placement: SECTION_TAGS.has(tag) ? ('section' as const) : ('element' as const),
        preview: 480,
        name: component.name,
        variant: variant.variant,
        size: variant.html.length,
        tooLarge: variant.html.length > limit,
        artboard: variant.artboard
      };
    })
  );
}
