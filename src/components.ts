// The project's components: what the artboards of the reserved "Components" canvas file mark with
// `data-component="<Name>"` (and `data-variant`), built by the agent from the repo's code or by
// hand. The agent lists them with canvas_components to reuse them, the Studio's Insert panel shows
// them in its "Project" group, and canvas_create / canvas_apply warn when new HTML looks like one
// of them without reusing it.
//
// Project component names start with an uppercase letter (`Button`, `PricingCard`), as components
// in code do; the Insert panel's wireframe kinds are lowercase (`hero`, `button`), so the two never
// mix even when a wireframe is dropped on the Components file.
import { parseDocument } from 'htmlparser2';

/** A project component's name: an uppercase letter, then letters, digits, `.`, `_` or `-`. */
export const COMPONENT_NAME = /^[A-Z][A-Za-z0-9._-]{0,79}$/;
/** The variant of a component without `data-variant`. */
export const DEFAULT_VARIANT = 'default';
/** The editor refuses larger inserts (the canvas4agents bridge's `insert` command). */
export const MAX_INSERT_HTML = 4000;

export interface ComponentVariant {
  readonly variant: string;
  /** The artboard it is on, in the Components file. */
  readonly artboard: string;
  /** The marked element's HTML exactly as written in the artboard. */
  readonly html: string;
}

export interface ProjectComponent {
  readonly name: string;
  readonly variants: readonly ComponentVariant[];
}

// The few node shapes of htmlparser2's DOM this module reads.
interface Node {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  parent?: Node | null;
  startIndex: number | null;
  endIndex: number | null;
}

const isElement = (node: Node) => node.type === 'tag' || node.type === 'script' || node.type === 'style';

function* elements(node: Node): Generator<Node> {
  for (const child of node.children ?? []) {
    if (!isElement(child)) continue;
    yield child;
    yield* elements(child);
  }
}

function parse(html: string): Node {
  return parseDocument(html, { withStartIndices: true, withEndIndices: true }) as unknown as Node;
}

/** The source of an element as written, from its start and end offsets. */
function sourceOf(html: string, node: Node): string {
  if (node.startIndex === null || node.endIndex === null) return '';
  return html.slice(node.startIndex, node.endIndex + 1);
}

/** A marked project component name, or undefined (wireframe kinds and other values). */
export function componentName(value: string | undefined): string | undefined {
  const name = value?.trim();
  return name && COMPONENT_NAME.test(name) ? name : undefined;
}

/**
 * The components marked in the artboards of the Components file, in the order they first appear.
 * The first element of each name and variant is its reference.
 */
export function extractComponents(
  artboards: readonly { readonly id: string; readonly html: string }[]
): ProjectComponent[] {
  const byName = new Map<string, Map<string, ComponentVariant>>();
  for (const artboard of artboards) {
    for (const element of elements(parse(artboard.html))) {
      const name = componentName(element.attribs?.['data-component']);
      if (!name) continue;
      const variant = element.attribs?.['data-variant']?.trim() || DEFAULT_VARIANT;
      const variants = byName.get(name) ?? new Map<string, ComponentVariant>();
      byName.set(name, variants);
      if (variants.has(variant)) continue;
      variants.set(variant, { variant, artboard: artboard.id, html: sourceOf(artboard.html, element) });
    }
  }
  return [...byName].map(([name, variants]) => ({ name, variants: [...variants.values()] }));
}

/** Tags that name what an element is: one with a class or a style is a styled instance of it. */
const SEMANTIC = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'nav',
  'header',
  'footer',
  'table',
  'form',
  'dialog',
  'details',
  'progress',
  'meter'
]);

const classes = (node: Node) => (node.attribs?.class ?? '').split(/\s+/).filter(Boolean);

/** "PricingCard" as "pricing-card", to find it in class names. */
const kebab = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[._\s]+/g, '-')
    .toLowerCase();

function insideMarked(node: Node, names: ReadonlySet<string>): boolean {
  for (let at: Node | null | undefined = node; at; at = at.parent) {
    const name = componentName(at.attribs?.['data-component']);
    if (name && names.has(name)) return true;
  }
  return false;
}

interface Signature {
  readonly name: string;
  readonly tags: ReadonlySet<string>;
  readonly classes: ReadonlySet<string>;
}

function signatures(components: readonly ProjectComponent[]): Signature[] {
  return components.map((component) => {
    const tags = new Set<string>();
    const names = new Set<string>();
    for (const variant of component.variants) {
      const root = elements(parse(variant.html)).next().value;
      if (!root?.name) continue;
      tags.add(root.name.toLowerCase());
      for (const name of classes(root)) names.add(name);
    }
    return { name: component.name, tags, classes: names };
  });
}

/**
 * Elements of `html` (a page or a fragment) that look like a project component but do not reuse
 * it, one line per component. A cheap heuristic, not a proof:
 *
 * - an element counts when neither it nor an ancestor is marked with a project component;
 * - it looks like a component when it shares a class with the component's reference root, has a
 *   class that contains the component's name ("btn-button", "pricing-card"), or has the same
 *   semantic tag as the reference root (button, input, nav, table…) and a class or inline style.
 *
 * It misses look-alikes built from other tags or classes, and may flag an element that is meant
 * to differ. Reference roots of plain `div` or `a` count only through their classes.
 */
export function reuseWarnings(html: string, components: readonly ProjectComponent[]): string[] {
  if (!components.length || !html.trim()) return [];
  const known = new Set(components.map((component) => component.name));
  const found = new Map<string, { count: number; tag: string }>();
  const list = signatures(components);
  for (const element of elements(parse(html))) {
    if (!element.name || insideMarked(element, known)) continue;
    const tag = element.name.toLowerCase();
    const own = classes(element);
    const styled = own.length > 0 || Boolean(element.attribs?.style?.trim());
    const match = list.find(
      (signature) =>
        own.some((name) => signature.classes.has(name)) ||
        (kebab(signature.name).length >= 3 &&
          own.some((name) => name.toLowerCase().includes(kebab(signature.name)))) ||
        (styled && SEMANTIC.has(tag) && signature.tags.has(tag))
    );
    if (!match) continue;
    const entry = found.get(match.name) ?? { count: 0, tag };
    entry.count++;
    found.set(match.name, entry);
  }
  return [...found].map(
    ([name, { count, tag }]) =>
      `${count === 1 ? `1 element (<${tag}>) looks` : `${count} elements (<${tag}>…) look`} like the project component ${name} but ${count === 1 ? 'does' : 'do'} not reuse it: copy its reference HTML from canvas_components (keeping data-component="${name}"), or add the new variant to the Components file.`
  );
}

/** The HTML an operation list of canvas_apply adds: the content of every HTML operation. */
export function addedHtml(operations: readonly { op: string; content?: string }[]): string {
  const html = new Set(['replace', 'setHtml', 'insertBefore', 'insertAfter', 'prepend', 'append']);
  return operations
    .filter((operation) => html.has(operation.op) && typeof operation.content === 'string')
    .map((operation) => operation.content)
    .join('\n');
}

/** The components of a canvas file read through a document store (the files, or the live Studio). */
export async function readComponents(store: {
  list: () => Promise<readonly { id: string }[]>;
  get: (id: string) => Promise<{ html: string } | undefined>;
}): Promise<ProjectComponent[]> {
  const artboards: { id: string; html: string }[] = [];
  for (const { id } of await store.list()) {
    const document = await store.get(id);
    if (document) artboards.push({ id, html: document.html });
  }
  return extractComponents(artboards);
}
