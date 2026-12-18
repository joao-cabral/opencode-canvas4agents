/** Largest element HTML a composer note carries. */
export const HTML_LIMIT = 4000;

/**
 * The element at `path` (child indexes from `<body>`, as the canvas and canvas_describe number
 * them; `''` is `<body>`) in an artboard's HTML, with a CSS selector for it.
 */
export function elementAt(html: string, path: string): { html: string; selector: string } | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let element: Element | undefined = doc.body;
  for (const step of path ? path.split('.') : []) {
    element = element?.children[Number(step)];
  }
  if (!element) return undefined;
  return { html: element.outerHTML.slice(0, HTML_LIMIT), selector: selectorOf(element) };
}

function selectorOf(start: Element): string {
  const parts: string[] = [];
  for (let el: Element | null = start; el && el.tagName !== 'HTML'; el = el.parentElement) {
    if (el.id) {
      parts.unshift(`#${CSS.escape(el.id)}`);
      break;
    }
    const tag = el.tagName.toLowerCase();
    const parent: Element | null = el.parentElement;
    const same = parent ? [...parent.children].filter((sibling) => sibling.tagName === el?.tagName) : [];
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(el) + 1})` : tag);
  }
  return parts.join(' > ');
}
