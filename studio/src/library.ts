// The component library of the Insert panel (library-panel.tsx): wireframe components the user
// drafts pages with. DOM-free, so unit tests can load it.
//
// Every component is one root element with inline styles and `data-component="<kind>"`, which the
// bridge keeps (it strips only its own `data-c4a-*` marks) and canvas_describe lists, so the agent
// reads a draft as "hero, pricing, sticky note…". Styles take the page's look: fonts are never
// set, text uses `currentColor`, lines and fills are `currentColor` mixed with transparent (so they
// read on light and dark pages), and the accent is the page's `--primary` or `--accent` variable
// when it has one. Inline styles survive copy and paste between artboards and tell the agent
// everything without a shared stylesheet.

export type LibraryGroup =
  'Project' | 'Structure' | 'Text' | 'Form' | 'Content' | 'Page blocks' | 'Free shapes';

export type LibraryItem = {
  /** Unique id (`[a-z0-9-]`), also the value of `data-component`. */
  kind: string;
  label: string;
  group: LibraryGroup;
  /** Extra words the search matches. */
  keywords?: string;
  html: string;
  /** `section` goes between the page's sections; `element` anywhere in the flow. */
  placement: 'section' | 'element';
  /** Right after inserting: edit its text, or pick its image. */
  after?: 'text' | 'image';
  /** Width the preview tile renders it at, in px. */
  preview: number;
};

/** The wireframe library's groups; the project's components ("Project") come first, from the server. */
export const LIBRARY_GROUPS: readonly LibraryGroup[] = [
  'Structure',
  'Text',
  'Form',
  'Content',
  'Page blocks',
  'Free shapes'
];

/** The few kinds the canvas's bottom toolbar keeps; the Insert panel has them all. */
export const TOOLBAR_KINDS: readonly string[] = ['text', 'button', 'image', 'section'];

/** The attribute that names a component in the saved HTML. */
export const KIND_ATTRIBUTE = 'data-component';

/** The bridge refuses larger inserts (canvas4agents `insertElement`). */
export const MAX_INSERT_HTML = 4000;

const LINE = 'color-mix(in srgb, currentColor 16%, transparent)';
const FIELD_LINE = 'color-mix(in srgb, currentColor 28%, transparent)';
const FILL = 'color-mix(in srgb, currentColor 5%, transparent)';
const MUTED = 'color-mix(in srgb, currentColor 66%, transparent)';
const SHAPE = 'color-mix(in srgb, currentColor 55%, transparent)';
const PRIMARY = 'var(--primary, var(--accent, #2563eb))';
const ON_PRIMARY = 'var(--primary-foreground, var(--on-primary, #fff))';
/** The accent as text: mixed with the text color, so it reads on light and dark pages. */
const ACCENT_TEXT = `color-mix(in srgb, ${PRIMARY} 70%, currentColor)`;
const TINT = `color-mix(in srgb, ${PRIMARY} 14%, transparent)`;
const RADIUS = 'var(--radius, 10px)';

const IMAGE_SRC =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 90'%3E%3Crect width='160' height='90' fill='%23888' fill-opacity='.18'/%3E%3Cpath d='M52 66l18-20 12 12 9-9 17 17z' fill='%23888' fill-opacity='.55'/%3E%3Ccircle cx='100' cy='34' r='7' fill='%23888' fill-opacity='.55'/%3E%3C/svg%3E";
const AVATAR_SRC =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='%23888' fill-opacity='.25'/%3E%3Ccircle cx='20' cy='16' r='7' fill='%23888' fill-opacity='.6'/%3E%3Cpath d='M6 40c2-9 8-13 14-13s12 4 14 13z' fill='%23888' fill-opacity='.6'/%3E%3C/svg%3E";

const PRIMARY_BUTTON = `display:inline-block;padding:12px 22px;border-radius:${RADIUS};background:${PRIMARY};color:${ON_PRIMARY};font-weight:600;text-decoration:none`;
const SECONDARY_BUTTON = `display:inline-block;padding:11px 21px;border:1px solid ${FIELD_LINE};border-radius:${RADIUS};color:inherit;font-weight:600;text-decoration:none`;
const FIELD = `font:inherit;color:inherit;background:transparent;padding:10px 12px;border:1px solid ${FIELD_LINE};border-radius:${RADIUS}`;
const LABEL = `margin:0;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:${MUTED}`;
const WRAP = 'max-width:1080px;margin:0 auto';
const SECTION_TITLE = 'margin:0 0 40px;text-align:center';
const GRID3 = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:24px';
const ICON = (path: string, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const STAR = 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z';

const grid = (columns: number) =>
  `<div data-component="grid-${columns}" data-c4a-row style="align-self:stretch;display:grid;grid-template-columns:repeat(${columns},minmax(0,1fr));gap:16px">${'<div data-c4a-column style="min-height:96px"></div>'.repeat(columns)}</div>`;

const feature = (title: string, path: string) =>
  `<div style="display:flex;flex-direction:column;gap:10px"><span style="display:inline-grid;place-items:center;width:40px;height:40px;border-radius:10px;background:${TINT};color:${ACCENT_TEXT}">${ICON(path)}</span><h3 style="margin:0">${title}</h3><p style="margin:0;color:${MUTED}">One or two lines on why this matters to the reader.</p></div>`;

const plan = (name: string, price: string, featured: boolean) =>
  `<div style="display:flex;flex-direction:column;gap:16px;padding:28px;border:${featured ? `2px solid ${PRIMARY}` : `1px solid ${LINE}`};border-radius:${RADIUS}"><h3 style="margin:0">${name}</h3><p style="margin:0;font-size:36px;font-weight:700">${price}<span style="font-size:15px;font-weight:400;color:${MUTED}"> /month</span></p><ul style="margin:0;padding-left:1.2em;line-height:1.8"><li>First benefit</li><li>Second benefit</li><li>Third benefit</li></ul><a href="#" style="${featured ? PRIMARY_BUTTON : SECONDARY_BUTTON};text-align:center">Choose ${name}</a></div>`;

const testimonial = (name: string) =>
  `<figure style="margin:0;display:flex;flex-direction:column;gap:16px;padding:24px;border:1px solid ${LINE};border-radius:${RADIUS}"><blockquote style="margin:0">“A short, specific quote about the result this customer got.”</blockquote><figcaption style="display:flex;align-items:center;gap:12px"><img alt="${name}" src="${AVATAR_SRC}" style="width:40px;height:40px;border-radius:50%"><span><strong>${name}</strong><br><span style="color:${MUTED};font-size:14px">Role, Company</span></span></figcaption></figure>`;

const faq = (question: string, open = false) =>
  `<details${open ? ' open' : ''} style="padding:16px 0;border-bottom:1px solid ${LINE}"><summary style="cursor:pointer;font-weight:600">${question}</summary><p style="margin:12px 0 0;color:${MUTED}">A clear, short answer to the question.</p></details>`;

const listItem = (title: string, first: boolean) =>
  `<li style="display:flex;align-items:center;gap:12px;padding:12px 16px${first ? '' : `;border-top:1px solid ${LINE}`}"><img alt="" src="${AVATAR_SRC}" style="width:36px;height:36px;border-radius:50%"><span style="flex:1"><strong>${title}</strong><br><span style="font-size:14px;color:${MUTED}">Secondary line</span></span><span style="font-size:14px;color:${MUTED}">2 min</span></li>`;

const cell = (text: string, head = false) =>
  `<${head ? 'th' : 'td'} style="padding:10px 12px;text-align:left;border-bottom:1px solid ${LINE}${head ? `;font-weight:600;color:${MUTED}` : ''}">${text}</${head ? 'th' : 'td'}>`;

const footerColumn = (title: string, links: string[]) =>
  `<div style="display:grid;gap:8px;align-content:start"><strong>${title}</strong>${links.map((link) => `<a href="#" style="color:${MUTED};text-decoration:none">${link}</a>`).join('')}</div>`;

const ELEMENT = 220;
const WIDE = 400;
const PAGE = 1000;
const SHAPES = 300;

export const LIBRARY: readonly LibraryItem[] = [
  // Structure
  {
    kind: 'section',
    label: 'Section',
    group: 'Structure',
    keywords: 'band block area',
    placement: 'section',
    preview: WIDE,
    html: '<section data-component="section" style="padding:64px 24px;min-height:160px"></section>'
  },
  {
    kind: 'box',
    label: 'Box',
    group: 'Structure',
    keywords: 'container div panel',
    placement: 'element',
    preview: ELEMENT,
    html: `<div data-component="box" style="align-self:stretch;padding:24px;min-height:96px;border:1px solid ${LINE};border-radius:${RADIUS}"></div>`
  },
  {
    kind: 'row',
    label: 'Row',
    group: 'Structure',
    keywords: 'flex horizontal stack inline',
    placement: 'element',
    preview: ELEMENT,
    html: '<div data-component="row" style="align-self:stretch;display:flex;flex-wrap:wrap;align-items:center;gap:16px;min-height:64px"></div>'
  },
  {
    kind: 'column',
    label: 'Column',
    group: 'Structure',
    keywords: 'flex vertical stack',
    placement: 'element',
    preview: ELEMENT,
    html: '<div data-component="column" style="align-self:stretch;display:flex;flex-direction:column;gap:12px;min-height:96px"></div>'
  },
  {
    kind: 'grid-2',
    label: 'Grid, 2 columns',
    group: 'Structure',
    keywords: 'columns layout two',
    placement: 'element',
    preview: WIDE,
    html: grid(2)
  },
  {
    kind: 'grid-3',
    label: 'Grid, 3 columns',
    group: 'Structure',
    keywords: 'columns layout three',
    placement: 'element',
    preview: WIDE,
    html: grid(3)
  },
  {
    kind: 'grid-4',
    label: 'Grid, 4 columns',
    group: 'Structure',
    keywords: 'columns layout four',
    placement: 'element',
    preview: WIDE,
    html: grid(4)
  },
  {
    kind: 'spacer',
    label: 'Spacer',
    group: 'Structure',
    keywords: 'gap space empty',
    placement: 'element',
    preview: ELEMENT,
    html: '<div data-component="spacer" aria-hidden="true" style="align-self:stretch;height:48px"></div>'
  },
  // Text
  {
    kind: 'heading-1',
    label: 'Heading 1',
    group: 'Text',
    keywords: 'h1 title',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: '<h1 data-component="heading-1">Page title</h1>'
  },
  {
    kind: 'heading-2',
    label: 'Heading 2',
    group: 'Text',
    keywords: 'h2 subtitle',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: '<h2 data-component="heading-2">Section title</h2>'
  },
  {
    kind: 'heading-3',
    label: 'Heading 3',
    group: 'Text',
    keywords: 'h3',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: '<h3 data-component="heading-3">Smaller heading</h3>'
  },
  {
    kind: 'text',
    label: 'Paragraph',
    group: 'Text',
    keywords: 'text body p copy',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: '<p data-component="text">Write your text here. A short paragraph that explains one idea.</p>'
  },
  {
    kind: 'label',
    label: 'Small label',
    group: 'Text',
    keywords: 'eyebrow caption overline tag',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: `<p data-component="label" style="${LABEL}">Label</p>`
  },
  {
    kind: 'list',
    label: 'List',
    group: 'Text',
    keywords: 'bullets ul points',
    placement: 'element',
    preview: ELEMENT,
    html: '<ul data-component="list" style="padding-left:1.25em;line-height:1.7"><li>First point</li><li>Second point</li><li>Third point</li></ul>'
  },
  {
    kind: 'quote',
    label: 'Quote',
    group: 'Text',
    keywords: 'blockquote citation',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: `<blockquote data-component="quote" style="margin:0;padding:4px 0 4px 20px;border-left:3px solid ${PRIMARY};font-size:1.25em;font-style:italic">“A short quote that makes the point.”</blockquote>`
  },
  {
    kind: 'link',
    label: 'Link',
    group: 'Text',
    keywords: 'anchor href',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: `<a data-component="link" href="#" style="color:${ACCENT_TEXT};text-decoration:underline;text-underline-offset:3px">Read more</a>`
  },
  // Form
  {
    kind: 'text-input',
    label: 'Text input',
    group: 'Form',
    keywords: 'field email input',
    placement: 'element',
    preview: ELEMENT,
    html: `<label data-component="text-input" style="display:grid;gap:6px;max-width:360px"><span style="font-weight:500">Email</span><input type="email" placeholder="you@example.com" style="${FIELD}"></label>`
  },
  {
    kind: 'textarea',
    label: 'Text area',
    group: 'Form',
    keywords: 'textarea message multiline',
    placement: 'element',
    preview: ELEMENT,
    html: `<label data-component="textarea" style="display:grid;gap:6px;max-width:480px"><span style="font-weight:500">Message</span><textarea rows="4" placeholder="Write your message" style="${FIELD};resize:vertical"></textarea></label>`
  },
  {
    kind: 'select',
    label: 'Select',
    group: 'Form',
    keywords: 'dropdown options',
    placement: 'element',
    preview: ELEMENT,
    html: `<label data-component="select" style="display:grid;gap:6px;max-width:360px"><span style="font-weight:500">Country</span><select style="${FIELD}"><option>Choose an option</option><option>Option A</option><option>Option B</option></select></label>`
  },
  {
    kind: 'checkbox',
    label: 'Checkbox',
    group: 'Form',
    keywords: 'check tick agree',
    placement: 'element',
    preview: ELEMENT,
    html: `<label data-component="checkbox" style="display:flex;width:fit-content;align-items:center;gap:8px;margin:8px 0"><input type="checkbox" checked style="width:16px;height:16px;margin:0;accent-color:${PRIMARY}"><span>Remember me</span></label>`
  },
  {
    kind: 'radio',
    label: 'Radio group',
    group: 'Form',
    keywords: 'radio options choice',
    placement: 'element',
    preview: ELEMENT,
    html: `<fieldset data-component="radio" style="display:grid;gap:8px;margin:8px 0;padding:0;border:0"><legend style="margin-bottom:8px;padding:0;font-weight:500">Billing</legend><label style="display:flex;align-items:center;gap:8px"><input type="radio" name="choice" checked style="margin:0;accent-color:${PRIMARY}"><span>Monthly</span></label><label style="display:flex;align-items:center;gap:8px"><input type="radio" name="choice" style="margin:0;accent-color:${PRIMARY}"><span>Yearly</span></label></fieldset>`
  },
  {
    kind: 'switch',
    label: 'Switch',
    group: 'Form',
    keywords: 'toggle on off',
    placement: 'element',
    preview: ELEMENT,
    html: `<label data-component="switch" style="display:flex;width:fit-content;align-items:center;gap:10px;margin:8px 0"><span role="switch" aria-checked="true" style="position:relative;display:inline-block;width:36px;height:20px;border-radius:999px;background:${PRIMARY}"><span style="position:absolute;top:2px;left:18px;width:16px;height:16px;border-radius:50%;background:#fff"></span></span><span>Notifications</span></label>`
  },
  {
    kind: 'button',
    label: 'Button',
    group: 'Form',
    keywords: 'primary cta action',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: `<a data-component="button" href="#" style="${PRIMARY_BUTTON};align-self:flex-start">Get started</a>`
  },
  {
    kind: 'button-secondary',
    label: 'Secondary button',
    group: 'Form',
    keywords: 'outline ghost action',
    placement: 'element',
    after: 'text',
    preview: ELEMENT,
    html: `<a data-component="button-secondary" href="#" style="${SECONDARY_BUTTON};align-self:flex-start">Learn more</a>`
  },
  // Content
  {
    kind: 'card',
    label: 'Card',
    group: 'Content',
    keywords: 'tile article',
    placement: 'element',
    preview: ELEMENT * 1.4,
    html: `<article data-component="card" style="display:flex;flex-direction:column;gap:12px;max-width:340px;padding:20px;border:1px solid ${LINE};border-radius:${RADIUS};background:${FILL}"><img alt="Card image" src="${IMAGE_SRC}" style="display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:6px"><h3 style="margin:0">Card title</h3><p style="margin:0;color:${MUTED}">A short description of what this card is about.</p><a href="#" style="color:${ACCENT_TEXT};font-weight:600;text-decoration:none">Learn more →</a></article>`
  },
  {
    kind: 'image',
    label: 'Image',
    group: 'Content',
    keywords: 'picture photo img',
    placement: 'element',
    after: 'image',
    preview: ELEMENT,
    html: `<img data-component="image" alt="Image" src="${IMAGE_SRC}" style="display:block;width:100%;max-width:640px;aspect-ratio:16/9;object-fit:cover;border-radius:${RADIUS}">`
  },
  {
    kind: 'avatar',
    label: 'Avatar',
    group: 'Content',
    keywords: 'profile user photo',
    placement: 'element',
    after: 'image',
    preview: 120,
    html: `<img data-component="avatar" alt="Avatar" src="${AVATAR_SRC}" style="display:block;width:48px;height:48px;border-radius:50%;object-fit:cover">`
  },
  {
    kind: 'icon',
    label: 'Icon',
    group: 'Content',
    keywords: 'symbol glyph star',
    placement: 'element',
    preview: 120,
    html: `<span data-component="icon" role="img" aria-label="Icon" style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:12px;background:${TINT};color:${ACCENT_TEXT}">${ICON(STAR, 22)}</span>`
  },
  {
    kind: 'badge',
    label: 'Badge',
    group: 'Content',
    keywords: 'pill tag chip status',
    placement: 'element',
    after: 'text',
    preview: 160,
    html: `<span data-component="badge" style="display:inline-block;align-self:flex-start;padding:3px 10px;border-radius:999px;background:${TINT};color:${ACCENT_TEXT};font-size:12px;font-weight:600">New</span>`
  },
  {
    kind: 'table',
    label: 'Table',
    group: 'Content',
    keywords: 'data rows columns',
    placement: 'element',
    preview: WIDE,
    html: `<table data-component="table" style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr>${['Name', 'Status', 'Amount'].map((text) => cell(text, true)).join('')}</tr></thead><tbody>${[
      ['First item', 'Active', '$120'],
      ['Second item', 'Paused', '$80'],
      ['Third item', 'Active', '$45']
    ]
      .map((row) => `<tr>${row.map((text) => cell(text)).join('')}</tr>`)
      .join('')}</tbody></table>`
  },
  {
    kind: 'item-list',
    label: 'Item list',
    group: 'Content',
    keywords: 'list rows feed people',
    placement: 'element',
    preview: WIDE,
    html: `<ul data-component="item-list" style="max-width:480px;margin:0;padding:0;list-style:none;border:1px solid ${LINE};border-radius:${RADIUS}">${['First item', 'Second item', 'Third item'].map((title, index) => listItem(title, index === 0)).join('')}</ul>`
  },
  {
    kind: 'video',
    label: 'Video',
    group: 'Content',
    keywords: 'player media embed',
    placement: 'element',
    preview: ELEMENT,
    html: `<div data-component="video" role="img" aria-label="Video" style="display:grid;place-items:center;width:100%;max-width:640px;aspect-ratio:16/9;border-radius:${RADIUS};background:color-mix(in srgb, currentColor 10%, transparent)"><span style="display:grid;place-items:center;width:64px;height:64px;border-radius:50%;background:${PRIMARY};color:${ON_PRIMARY}"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></span></div>`
  },
  // Page blocks
  {
    kind: 'navbar',
    label: 'Navbar',
    group: 'Page blocks',
    keywords: 'header navigation menu top',
    placement: 'section',
    preview: PAGE,
    html: `<header data-component="navbar" style="display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 24px;border-bottom:1px solid ${LINE}"><a href="#" style="color:inherit;font-size:18px;font-weight:700;text-decoration:none">Brand</a><nav aria-label="Main" style="display:flex;gap:24px">${[
      'Product',
      'Pricing',
      'About'
    ]
      .map((link) => `<a href="#" style="color:inherit;text-decoration:none">${link}</a>`)
      .join('')}</nav><a href="#" style="${PRIMARY_BUTTON};padding:8px 16px">Sign up</a></header>`
  },
  {
    kind: 'hero',
    label: 'Hero',
    group: 'Page blocks',
    keywords: 'banner headline intro top',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="hero" aria-label="Hero" style="padding:96px 24px;text-align:center"><div style="display:flex;flex-direction:column;align-items:center;gap:20px;max-width:760px;margin:0 auto"><p style="${LABEL}">New release</p><h1 style="margin:0;font-size:clamp(36px,6vw,60px);line-height:1.05;letter-spacing:-.02em">A clear headline for what you do</h1><p style="margin:0;max-width:560px;font-size:18px;color:${MUTED}">One or two sentences that explain the value and who it is for.</p><div style="display:flex;flex-wrap:wrap;justify-content:center;gap:12px"><a href="#" style="${PRIMARY_BUTTON}">Get started</a><a href="#" style="${SECONDARY_BUTTON}">See how it works</a></div></div></section>`
  },
  {
    kind: 'features',
    label: 'Features grid',
    group: 'Page blocks',
    keywords: 'benefits services grid',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="features" aria-label="Features" style="padding:80px 24px"><div style="${WRAP}"><h2 style="${SECTION_TITLE}">Everything you need</h2><div style="${GRID3}">${feature('Fast setup', 'M13 2L4 14h7l-1 8 9-12h-7z')}${feature('Safe by default', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z')}${feature('Works together', 'M17 20v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 10a4 4 0 100-8 4 4 0 000 8M21 20v-2a4 4 0 00-3-3.9')}</div></div></section>`
  },
  {
    kind: 'pricing',
    label: 'Pricing',
    group: 'Page blocks',
    keywords: 'plans tiers price',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="pricing" aria-label="Pricing" style="padding:80px 24px"><div style="${WRAP}"><h2 style="${SECTION_TITLE}">Simple pricing</h2><div style="${GRID3}">${plan('Starter', '$9', false)}${plan('Pro', '$29', true)}${plan('Team', '$79', false)}</div></div></section>`
  },
  {
    kind: 'testimonials',
    label: 'Testimonials',
    group: 'Page blocks',
    keywords: 'reviews quotes social proof',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="testimonials" aria-label="Testimonials" style="padding:80px 24px"><div style="${WRAP}"><h2 style="${SECTION_TITLE}">What people say</h2><div style="${GRID3}">${testimonial('Alex Morgan')}${testimonial('Sam Lee')}${testimonial('Jordan Diaz')}</div></div></section>`
  },
  {
    kind: 'faq',
    label: 'FAQ',
    group: 'Page blocks',
    keywords: 'questions answers accordion',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="faq" aria-label="FAQ" style="padding:80px 24px"><div style="max-width:720px;margin:0 auto"><h2 style="${SECTION_TITLE}">Questions</h2>${faq('How does it work?', true)}${faq('Can I cancel at any time?')}${faq('Do you offer support?')}${faq('Is there a free trial?')}</div></section>`
  },
  {
    kind: 'cta',
    label: 'Call to action',
    group: 'Page blocks',
    keywords: 'cta banner signup',
    placement: 'section',
    preview: PAGE,
    html: `<section data-component="cta" aria-label="Call to action" style="padding:64px 24px"><div style="display:flex;flex-direction:column;align-items:center;gap:16px;max-width:960px;margin:0 auto;padding:48px 32px;border-radius:calc(${RADIUS} * 2);background:${TINT};text-align:center"><h2 style="margin:0">Ready to start?</h2><p style="margin:0;color:${MUTED}">One line that removes the last doubt.</p><a href="#" style="${PRIMARY_BUTTON}">Get started</a></div></section>`
  },
  {
    kind: 'footer',
    label: 'Footer',
    group: 'Page blocks',
    keywords: 'bottom links copyright',
    placement: 'section',
    preview: PAGE,
    html: `<footer data-component="footer" style="padding:48px 24px;border-top:1px solid ${LINE};font-size:14px"><div style="${WRAP};display:flex;flex-wrap:wrap;justify-content:space-between;gap:32px"><div style="display:grid;gap:8px;max-width:280px;align-content:start"><strong>Brand</strong><span style="color:${MUTED}">A short line about the company.</span></div><nav aria-label="Footer" style="display:flex;flex-wrap:wrap;gap:48px">${footerColumn('Product', ['Features', 'Pricing'])}${footerColumn('Company', ['About', 'Contact'])}</nav></div><p style="${WRAP};padding-top:32px;color:${MUTED}">© 2026 Brand. All rights reserved.</p></footer>`
  },
  // Free shapes: in the flow (inline blocks that line up and wrap), sized by their handles; the
  // canvas's Alt + drag moves one freely (relative offsets).
  {
    kind: 'shape-rectangle',
    label: 'Rectangle',
    group: 'Free shapes',
    keywords: 'box wireframe placeholder',
    placement: 'element',
    preview: SHAPES,
    html: `<div data-component="shape-rectangle" role="img" aria-label="Rectangle" style="display:inline-block;vertical-align:middle;width:200px;height:120px;margin:8px;border:2px solid ${SHAPE};border-radius:4px"></div>`
  },
  {
    kind: 'shape-circle',
    label: 'Circle',
    group: 'Free shapes',
    keywords: 'ellipse round wireframe',
    placement: 'element',
    preview: SHAPES,
    html: `<div data-component="shape-circle" role="img" aria-label="Circle" style="display:inline-block;vertical-align:middle;width:120px;height:120px;margin:8px;border:2px solid ${SHAPE};border-radius:50%"></div>`
  },
  {
    kind: 'shape-line',
    label: 'Line',
    group: 'Free shapes',
    keywords: 'divider rule stroke',
    placement: 'element',
    preview: SHAPES,
    html: `<div data-component="shape-line" role="separator" style="display:inline-block;vertical-align:middle;width:240px;height:0;margin:8px;border-top:2px solid ${SHAPE}"></div>`
  },
  {
    kind: 'shape-arrow',
    label: 'Arrow',
    group: 'Free shapes',
    keywords: 'pointer flow connector',
    placement: 'element',
    preview: SHAPES,
    html: `<svg data-component="shape-arrow" role="img" aria-label="Arrow" width="240" height="24" viewBox="0 0 240 24" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;margin:8px;color:${SHAPE}"><path d="M2 12h234M224 4l12 8-12 8" vector-effect="non-scaling-stroke"/></svg>`
  },
  {
    kind: 'sticky-note',
    label: 'Sticky note',
    group: 'Free shapes',
    keywords: 'note comment post-it annotation',
    placement: 'element',
    after: 'text',
    preview: SHAPES,
    html: '<aside data-component="sticky-note" aria-label="Sticky note" style="display:inline-block;vertical-align:top;width:200px;min-height:120px;margin:8px;padding:16px;background:#fef08a;color:#422006;box-shadow:0 2px 8px rgba(0,0,0,.18);line-height:1.4">A note for the agent: what goes here.</aside>'
  }
];

/** Items whose label, group, kind or keywords contain every word of `query`. */
export function searchLibrary(query: string, items: readonly LibraryItem[] = LIBRARY): LibraryItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((item) => {
    const text = `${item.label} ${item.group} ${item.kind} ${item.keywords ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * A rule that hides the insert buttons of the bottom toolbar that are not in `toolbar` (the
 * toolbar draws a button for every insertable; only they are draggable there).
 */
export function hiddenToolbarCss(items: readonly LibraryItem[], toolbar: readonly string[]): string {
  const hidden = items.filter((item) => !toolbar.includes(item.kind));
  if (!hidden.length) return '';
  const labels = hidden.map((item) => `[aria-label="${item.label.replace(/["\\]/g, '\\$&')}"]`).join(',');
  return `.c4a-tool-bar .c4a-tool[draggable="true"]:is(${labels}){display:none}`;
}
