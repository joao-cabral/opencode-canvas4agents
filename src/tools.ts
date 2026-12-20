import type { ToolContext, ToolEditor } from '@opencode/plugin/promise/tool';
import {
  apply,
  applyOperations,
  type DocumentStore,
  describe,
  OPERATION_TYPES,
  type Operation,
  read
} from 'canvas4agents/agent';
import { type AgentEventInput, callLabel, createLabel, editLabel } from './activity.js';
import { type Artboard, type ArtboardInput, type Canvas, label, validWidth } from './canvas.js';
import {
  addedHtml,
  MAX_INSERT_HTML,
  type ProjectComponent,
  readComponents,
  reuseWarnings
} from './components.js';
import { type ArtboardCheck, checkReport } from './design/check.js';
import { briefLine, findDesignContext } from './design/context.js';
import { hubId, isLive, liveFile, liveStore, localId, savedComments } from './live.js';
import type { Options } from './options.js';
import { COMPONENTS_FILE, type Project } from './project.js';
import { activityOf, designKey, designOf, draftsOf, type Runtime } from './studio.js';

/** How long capture and comment replies wait for the studio to open the canvas. */
export const OPEN_TIMEOUT_MS = 20_000;

export interface ToolDeps {
  readonly state: Runtime;
  /** The canvas files of the session's project folder. */
  readonly project: Project;
  /** Asks the window to open the studio on a canvas file (and the artboards just made there). */
  /** Opens the Studio on `file` for `sessionID`, the session whose agent asked (canvasEvent). */
  readonly open: (file: Canvas, artboards?: readonly Artboard[], sessionID?: string) => Promise<void>;
  /** Remembers the folder (plugin storage). */
  readonly remember: () => Promise<void>;
  readonly options?: Pick<Options, 'proposals'>;
}

const WORKFLOW =
  'The canvas4agents canvas shows the artboards of this project to the user, who edits them by hand in the Studio panel while you work.';
/** How canvas files are chosen; every tool that takes `file` says so. */
const FILES =
  'A project has canvas files (such as "Main", "Landing", "Components"), each with its own artboards and comments. Pass `file` (name or slug) to work in one; without it a tool uses the file open in the Studio, else the one changed last. Artboard ids may be qualified by file as `<file>:<id>` (canvas_list gives them so).';
/** Drafts the user builds from the Studio's Insert panel (studio/src/library.ts). */
const DRAFTS =
  "Elements with a lowercase `data-component` attribute (navbar, hero, pricing, card, text-input, shape-rectangle, sticky-note…) were placed by the user from the Studio's component library: a wireframe draft of their intent. Build on it: keep its structure, order and text unless asked otherwise, then design it properly; a sticky-note holds instructions for you, free shapes sketch layout, and images with a `data:image/svg+xml` src are placeholders.";
/** Project components (`src/components.ts`). */
const REUSE =
  'Reuse the project\'s components first: canvas_components lists them (elements marked `data-component="<Name>"`, uppercase first letter, on the "Components" file) with reference HTML to copy, keeping the marks. If something new is needed, add it to the "Components" file too.';

/** The project's design brief (`design/context.ts`). */
const BRIEF =
  "Follow the project's DESIGN.md (and PRODUCT.md) at its root: canvas_design_context returns their summary. With none, do not invent a style: suggest setting one up first (the craft-setup skill, or impeccable init and impeccable document, when installed) or ask the user for the brand.";
/** The design check after writes (`design/detector.ts`). */
const CHECK =
  "When Impeccable's detector is installed, the result lists design-check findings (contrast, text size, anti-patterns) for the HTML just written: fix them with canvas_apply.";

/** The rule on proposals, from the `proposals` option. */
function proposalsRule(proposals: 1 | 2): string {
  return proposals === 2
    ? 'For a NEW screen or a significant visual change, make 2 proposals in one call: `group` named after the screen, artboards named "Proposal A" and "Proposal B", different in a way that matters (layout, hierarchy or style), not in details. The user keeps one with "Keep this" in the Studio and you get a note saying which; continue from that one. Small or exactly described changes are a single artboard or canvas_apply.'
    : 'Make one design per screen unless the user asks for options; pass 2 to 4 variations with a `group` only then.';
}

/** The tools' descriptions for these options. */
export function descriptions(options: Pick<Options, 'proposals'> = { proposals: 2 }) {
  return {
    create: [
      'Create artboards on the canvas4agents canvas of this project: pages or components as complete, self-contained HTML documents (inline CSS, no external files except web fonts and images by https URL).',
      'Pass one artboard, or 2 to 4 variations of the same thing with a `group` name: they are placed next to each other so the user can compare them, edit any of them and delete the ones they do not want.',
      proposalsRule(options.proposals),
      BRIEF,
      `\`file\` names the canvas file (created when new, such as a new "Onboarding" flow); without it the artboards go to the file open in the Studio, else the one changed last. ${REUSE} The result warns when new HTML looks like a project component without reusing it.`,
      'The Studio panel opens on the canvas. To change an existing artboard use canvas_apply, never create it again.',
      CHECK,
      "After creating, stop and wait: the user's edits, selections and comments arrive in their next message."
    ].join(' '),
    list: `${WORKFLOW} ${FILES} List the canvas files and their artboards: id (qualified by file), name, group, version, size, and who edited each last ("human" or "agent"). \`file\` lists one file only.`,
    read: `${WORKFLOW} Return an artboard's current HTML exactly as it is now, including the user's hand edits, and the \`version\` to send as \`baseVersion\` to canvas_apply. HTML from earlier in the conversation may be stale: read or describe before every change and after a conflict. Never rewrite an artboard from memory. ${FILES} ${DRAFTS}`,
    describe: `${WORKFLOW} Return a short outline of an artboard and its current \`version\`: one line per element with its id in brackets, tag, #id/.classes, useful attributes and short text. Use the ids as \`nodeId\` in canvas_apply (the nodeId in a selected-element note from the user is the same id). Cheaper than canvas_read for finding targets; when the outline is truncated, describe a subtree with \`root\`. ${FILES} ${DRAFTS}`,
    apply: `Change part of an artboard. Operations run in order on its CURRENT HTML; everything you do not target, including the user's hand edits, stays byte for byte. All or nothing: if one operation fails, nothing is saved.

Target each element by \`selector\` (CSS: prefer #id, [data-*] or a class unique to it) or by \`nodeId\` (from canvas_describe, or from a selected-element note). A target must match exactly one element unless \`all: true\`; otherwise nothing is saved and the error lists what matched.

Ops: replace (element to \`content\` HTML), setHtml (children to \`content\` HTML), setText (children to \`content\` as plain text), setAttributes (\`attributes\`; null removes one), remove, insertBefore / insertAfter / prepend / append (\`content\` HTML), appendCss (\`content\` CSS in a new <style> at the end of <head>; no target).

\`baseVersion\` is required: the version from your latest canvas_read or canvas_describe, or from your last successful canvas_apply. Apply only the change that was asked. \`conflict\` means the artboard changed after that version (by hand when editedBy is "human"): nothing was saved; read it again and reapply only your change on the current HTML with the new version. Never resend older HTML: it would erase the user's edits.

The artboard is \`id\` in \`file\` (or a qualified id \`<file>:<id>\`); without either, the file open in the Studio. ${REUSE} The result warns when added HTML looks like a project component without reusing it. ${CHECK}${options.proposals === 2 ? ' A significant visual change of a screen is 2 new proposals made with canvas_create (see its description), not a rewrite here.' : ''}`,
    capture:
      "Return an image of an artboard as the Studio renders it now; `rect` crops a part of the page (page px from the top-left). Use it to check a change visually. Opens the Studio panel (on the artboard's file) when it shows another.",
    comments:
      'List the comments the user pinned to elements of the artboards: artboard id (qualified by file), `nodeId` of the element, text and replies. Every file unless `file` or a qualified `artboard` is given. Resolved ones are left out unless asked.',
    reply:
      "Reply to a comment as the assistant, for example to say what you changed for it. Apply the change with canvas_apply first. Opens the Studio panel on the comment's file when it shows another.",
    components: `List the project's components so you reuse them before inventing new ones: each element marked \`data-component="<Name>"\` (uppercase first letter, like a component in code) with \`data-variant\` on the artboards of the canvas file "Components", with its variants, the artboard it is on and its reference HTML. Copy the reference HTML into new artboards keeping both attributes; the user also inserts them from the Studio's Insert panel (Project group; up to ${MAX_INSERT_HTML} characters each).

To build or update the Components file from the code: read the project's DESIGN.md first (canvas_design_context; its tokens and component rules are the brief), then the repo's tokens (CSS variables, Tailwind config or theme) and its components (React or other component files: props, variants, states), then make one artboard per component or family with canvas_create (\`file: "Components"\`) or change them with canvas_apply. Show every variant and state (default, hover, disabled, error…) as its own element with \`data-component\` and \`data-variant\` (such as "primary", "secondary-disabled"), self-contained: inline styles with the token values (CSS variables with literal fallbacks), so a copy looks right on any artboard. Keep each under ${MAX_INSERT_HTML} characters when you can. The user may edit or add marked elements there by hand: anything marked counts. Where the code and DESIGN.md disagree, the code wins: note it for the user.`,
    context: `Return the project's design brief: the path and a short summary of DESIGN.md (the design system: tokens in its frontmatter, colors, typography, components, rules, decisions) and PRODUCT.md (product, users, voice) at the project root, and which design skills are installed (Craft, Impeccable) and whether the design check runs. Call it before designing a new screen or building the Components file, and follow what it says. With no DESIGN.md, do not invent a style: suggest the craft-setup skill (or impeccable init and impeccable document) first, or ask the user for the brand.`
  };
}

export const DESCRIPTIONS = descriptions();

const ID = {
  type: 'string',
  description: 'Artboard id from canvas_list, such as "landing:home" (file:id) or "home" with `file`'
} as const;
const FILE = {
  type: 'string',
  maxLength: 200,
  description: 'Canvas file name or slug, such as "Landing"; default: the file open in the Studio'
} as const;

const OPERATION = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: [...OPERATION_TYPES] },
    selector: { type: 'string', maxLength: 2000, description: 'CSS selector of the target element' },
    nodeId: { type: 'string', maxLength: 500, description: 'Element id from canvas_describe, such as 1.0.2' },
    content: {
      type: 'string',
      description:
        'HTML for replace/setHtml/insertBefore/insertAfter/prepend/append, plain text for setText, CSS for appendCss'
    },
    attributes: {
      type: 'object',
      additionalProperties: { type: ['string', 'null'] },
      description: 'setAttributes: name to value; null removes the attribute'
    },
    all: { type: 'boolean', description: 'Change every element the selector matches' }
  },
  required: ['op'],
  additionalProperties: false
} as const;

const RECT = {
  type: 'object',
  properties: {
    x: { type: 'number', minimum: 0 },
    y: { type: 'number', minimum: 0 },
    width: { type: 'number', exclusiveMinimum: 0 },
    height: { type: 'number', exclusiveMinimum: 0 }
  },
  required: ['x', 'y', 'width', 'height'],
  additionalProperties: false
} as const;

const INPUTS = {
  create: {
    type: 'object',
    properties: {
      file: {
        ...FILE,
        description:
          'Canvas file name, such as "Landing" or "Components"; made when new. Default: the file open in the Studio, else the one changed last'
      },
      group: {
        type: 'string',
        description:
          'Name shared by variations of the same thing, such as "Pricing card". Required for 2 or more.'
      },
      artboards: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Short name, such as Home or Bold' },
            html: { type: 'string', description: 'Full HTML document' },
            width: {
              type: 'integer',
              minimum: 240,
              maximum: 3840,
              description: 'Desktop width in px; default 1280. Use about 480 for a single component.'
            }
          },
          required: ['name', 'html'],
          additionalProperties: false
        }
      }
    },
    required: ['artboards'],
    additionalProperties: false
  },
  list: { type: 'object', properties: { file: FILE }, additionalProperties: false },
  read: { type: 'object', properties: { id: ID, file: FILE }, required: ['id'], additionalProperties: false },
  describe: {
    type: 'object',
    properties: {
      id: ID,
      file: FILE,
      root: { type: 'string', description: 'Outline only this element id and what is inside it' },
      maxNodes: { type: 'integer', minimum: 10, maximum: 2000, description: 'Default 250' },
      maxDepth: { type: 'integer', minimum: 0, maximum: 80 }
    },
    required: ['id'],
    additionalProperties: false
  },
  apply: {
    type: 'object',
    properties: {
      id: ID,
      file: FILE,
      baseVersion: { type: 'string', minLength: 1, description: 'Version you last read the artboard at' },
      operations: { type: 'array', minItems: 1, maxItems: 50, items: OPERATION }
    },
    required: ['id', 'baseVersion', 'operations'],
    additionalProperties: false
  },
  capture: {
    type: 'object',
    properties: {
      id: ID,
      file: FILE,
      rect: RECT,
      width: { type: 'integer', minimum: 64, maximum: 1024, description: 'Image width; default 1024' }
    },
    required: ['id'],
    additionalProperties: false
  },
  comments: {
    type: 'object',
    properties: {
      artboard: { type: 'string', description: 'Only the comments of this artboard id' },
      file: { ...FILE, description: 'Only the comments of this canvas file; default: every file' },
      includeResolved: { type: 'boolean' }
    },
    additionalProperties: false
  },
  reply: {
    type: 'object',
    properties: {
      commentId: { type: 'string' },
      body: { type: 'string', minLength: 1, maxLength: 4000 },
      file: { ...FILE, description: 'The canvas file of the comment; found by its id without it' }
    },
    required: ['commentId', 'body'],
    additionalProperties: false
  },
  components: { type: 'object', properties: {}, additionalProperties: false },
  context: { type: 'object', properties: {}, additionalProperties: false }
} as const;

const text = (value: unknown) => ({
  content: typeof value === 'string' ? value : JSON.stringify(value, null, 2)
});

/** `"landing:home"` as file `landing` and artboard `home`; a plain id has no file. */
export function splitId(id: string): { file?: string; id: string } {
  const at = id.indexOf(':');
  return at > 0 ? { file: id.slice(0, at), id: id.slice(at + 1) } : { id };
}

/** An artboard id qualified by its file, as the tools give them. */
export const qualified = (file: Pick<Canvas, 'slug'>, id: string) => `${file.slug}:${id}`;

/** Validates the create input beyond its schema, so a bad call explains itself. */
export function parseCreate(input: unknown): { file?: string; group?: string; artboards: ArtboardInput[] } {
  const { group, artboards, file } = (input ?? {}) as {
    group?: unknown;
    artboards?: unknown;
    file?: unknown;
  };
  if (!Array.isArray(artboards) || artboards.length < 1 || artboards.length > 4) {
    throw new Error('Pass 1 to 4 artboards.');
  }
  const parsed = artboards.map((item, index) => {
    const { name, html, width } = (item ?? {}) as { name?: unknown; html?: unknown; width?: unknown };
    if (typeof html !== 'string' || !html.trim()) throw new Error(`Artboard ${index + 1} has no html.`);
    return {
      name: typeof name === 'string' && name.trim() ? name.trim() : `Artboard ${index + 1}`,
      html,
      ...(validWidth(width) ? { width } : {})
    };
  });
  const name = typeof group === 'string' && group.trim() ? group.trim() : undefined;
  if (parsed.length > 1 && !name) throw new Error('Variations need a `group` name.');
  const fileName = typeof file === 'string' && file.trim() ? file.trim().slice(0, 200) : undefined;
  return { ...(fileName ? { file: fileName } : {}), ...(name ? { group: name } : {}), artboards: parsed };
}

/** Adds the canvas tools to the session's tool set. */
export function addTools(editor: ToolEditor, deps: ToolDeps): void {
  const { state, project } = deps;
  const text$ = descriptions(deps.options);

  const fileList = () =>
    project
      .files()
      .map((file) => `${file.fileName} (${file.slug})`)
      .join(', ');

  /** The file open in the Studio, else the one it showed last, else the one changed last. */
  const defaultFile = async (): Promise<Canvas> => {
    await project.sync();
    return (await liveFile(state.hub, project)) ?? project.file(project.open) ?? (await project.recent());
  };

  /** The file `ref` names (made when `create`), else the default file. */
  const fileFor = async (ref: string | undefined, create = false): Promise<Canvas> => {
    await project.sync();
    if (!ref?.trim()) return defaultFile();
    const found = project.file(ref);
    if (found) return found;
    if (create) return project.createFile(ref);
    throw new Error(`No canvas file "${ref}". The files are: ${fileList()}.`);
  };

  /** The file and local id of an artboard: by `file`, a qualified id, or the one file that has it. */
  const target = async (input: { id: string; file?: string }): Promise<{ file: Canvas; id: string }> => {
    const parts = splitId(input.id);
    const ref = input.file ?? parts.file;
    if (ref) return { file: await fileFor(ref), id: parts.id };
    const file = await defaultFile();
    await file.sync(0);
    if (file.get(parts.id)) return { file, id: parts.id };
    const owners: Canvas[] = [];
    for (const other of project.files()) {
      await other.sync(0);
      if (other.get(parts.id)) owners.push(other);
    }
    return { file: owners.length === 1 && owners[0] ? owners[0] : file, id: parts.id };
  };

  /** The studio when it shows this file, else the files. */
  const source = async (file: Canvas): Promise<{ store: DocumentStore; live: boolean }> => {
    const hub = state.hub;
    if (hub && (await isLive(hub, file))) return { store: liveStore(hub, file), live: true };
    return { store: file.store(), live: false };
  };

  /** The project's components, from the Components file as the Studio or the files have it. */
  const components = async (): Promise<ProjectComponent[]> => {
    await project.sync();
    const file = project.file(COMPONENTS_FILE.slug);
    if (!file) return [];
    await file.sync();
    return readComponents((await source(file)).store);
  };

  /** Warnings for HTML that looks like a project component without reusing it (not on the Components file). */
  const reuse = async (file: Canvas, html: string): Promise<string[]> =>
    file.slug === COMPONENTS_FILE.slug ? [] : reuseWarnings(html, await components());

  /**
   * Runs the design check on HTML just written and returns the lines for the result: none when it is
   * off, not installed, clean or failed (a check never fails a tool).
   */
  const designCheck = async (file: Canvas, written: readonly { id: string; html: string }[]) => {
    const results = await designOf(state).check(
      project.directory,
      written.map((entry) => ({ key: designKey(file, entry.id), name: entry.id, html: entry.html }))
    );
    if (!results) return [];
    return checkReport(
      written.flatMap((entry) => {
        const check: ArtboardCheck | undefined = results.get(designKey(file, entry.id));
        return check ? [{ label: qualified(file, entry.id), check }] : [];
      })
    );
  };

  /** Opens the studio on this file and waits until it is connected with it. */
  const live = async (file: Canvas, sessionID?: string) => {
    const hub = state.hub;
    if (!hub)
      throw new Error(
        `The live connection to the Studio is not running: ${state.hubError ?? 'unknown error'}.`
      );
    if (await isLive(hub, file)) return hub;
    await project.setOpen(file.slug);
    await deps.open(file, [], sessionID);
    const until = Date.now() + OPEN_TIMEOUT_MS;
    while (Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (await isLive(hub, file)) return hub;
    }
    throw new Error(
      `The Studio panel is not open on the file "${file.fileName}". Ask the user to open it (command "canvas4agents: Open studio") and try again.`
    );
  };

  const feed = activityOf(state);
  const nameOf = (file: Canvas, id: string) => {
    const artboard = file.get(id);
    return artboard ? label(artboard) : id;
  };

  type Call = Omit<AgentEventInput, 'canvas' | 'file' | 'phase' | 'ok'>;

  /**
   * Runs a tool call between its start and end events on the project's activity stream, which
   * the Studio shows as the agent's cursor and status (activity.ts) on the file's canvas. `end`
   * refines the end event from the result and says whether the call did what it was asked.
   */
  async function track<T>(
    context: ToolContext | undefined,
    file: Canvas | undefined,
    call: Call,
    run: () => Promise<T>,
    end?: (result: T) => { ok: boolean; call?: Partial<Call> }
  ): Promise<T> {
    if (context?.sessionID) feed.touch(project.key, context.sessionID);
    const where = { canvas: project.key, ...(file ? { file: file.slug } : {}) };
    feed.publish({ ...call, ...where, phase: 'start' });
    let ok = false;
    let after: Partial<Call> = {};
    try {
      const result = await run();
      const outcome = end?.(result) ?? { ok: true };
      ok = outcome.ok;
      after = outcome.call ?? {};
      return result;
    } finally {
      feed.publish({ ...call, ...after, ...where, phase: 'end', ok });
    }
  }

  editor.add({
    name: 'canvas_create',
    description: text$.create,
    input: INPUTS.create,
    options: { codemode: false },
    execute: async (input, context) => {
      // The Studio shows a placeholder while the input streams (drafts.ts); it ends here.
      const drafts = draftsOf(state);
      const call = context?.id;
      let parsed: ReturnType<typeof parseCreate>;
      let file: Canvas;
      try {
        parsed = parseCreate(input);
        file = await fileFor(parsed.file, true);
      } catch (error) {
        if (call) drafts.failed(call, 'failed');
        throw error;
      }
      const { group, artboards } = parsed;
      const created = await track(
        context,
        file,
        {
          action: 'create',
          label: createLabel(
            group,
            artboards.map((artboard) => artboard.name)
          )
        },
        async () => {
          try {
            const made = await file.create(artboards, group);
            // Before the end events, so the Studio swaps its placeholders in place.
            if (call)
              drafts.created(
                call,
                made.map((artboard) => artboard.id),
                file.slug
              );
            return made;
          } catch (error) {
            if (call) drafts.failed(call, 'failed');
            throw error;
          }
        },
        ([first]) => ({
          ok: true,
          call: first ? { artboard: first.id, label: `Creating ${label(first)}` } : {}
        })
      );
      // One more end event per further variation: the Studio places each at its cursor.
      for (const artboard of created.slice(1)) {
        feed.publish({
          canvas: project.key,
          file: file.slug,
          action: 'create',
          artboard: artboard.id,
          label: `Creating ${label(artboard)}`,
          phase: 'end',
          ok: true
        });
      }
      await project.setOpen(file.slug);
      await deps.remember();
      await deps.open(file, created, context?.sessionID);
      const warnings = await reuse(file, artboards.map((artboard) => artboard.html).join('\n'));
      const checked = await designCheck(
        file,
        created.map((artboard, index) => ({ id: artboard.id, html: artboards[index]?.html ?? '' }))
      );
      const brief = await findDesignContext(project.directory);
      const lines = created.map((artboard) => `- ${qualified(file, artboard.id)}: ${label(artboard)}`);
      return text(
        [
          `Created ${created.length} artboard${created.length === 1 ? '' : 's'} in the canvas file "${file.fileName}" (files in ${file.root}):`,
          ...lines,
          ...(warnings.length
            ? ['', 'Project components not reused:', ...warnings.map((line) => `- ${line}`)]
            : []),
          ...(checked.length ? ['', ...checked] : []),
          ...(brief.design ? [] : ['', briefLine(brief)]),
          '',
          'The user sees them in the Studio panel. Wait for their feedback; change an artboard with canvas_describe and canvas_apply.'
        ].join('\n')
      );
    }
  });

  editor.add({
    name: 'canvas_list',
    description: text$.list,
    input: INPUTS.list,
    execute: async (input, context) => {
      const { file: ref } = input as { file?: string };
      return track(context, undefined, callLabel('list'), async () => {
        if (!ref) await project.sync(0);
        const files = ref ? [await fileFor(ref)] : project.files();
        const shown = await liveFile(state.hub, project);
        const fallback = await defaultFile();
        const listed = [];
        for (const file of files) {
          await file.sync(0);
          const { store } = await source(file);
          const documents = new Map((await store.list()).map((document) => [document.id, document]));
          const artboards = file.list().flatMap((artboard) => {
            const document = documents.get(artboard.id);
            if (!document) return [];
            return [
              {
                id: qualified(file, artboard.id),
                name: artboard.name,
                ...(artboard.group ? { group: artboard.group } : {}),
                version: document.version,
                editedBy: document.editedBy,
                bytes: document.bytes
              }
            ];
          });
          listed.push({ file: file.slug, name: file.fileName, artboards });
        }
        return text({
          studio: shown ? `open on the file "${shown.fileName}"` : 'closed',
          defaultFile: fallback.slug,
          files: listed
        });
      });
    }
  });

  editor.add({
    name: 'canvas_read',
    description: text$.read,
    input: INPUTS.read,
    execute: async (input, context) => {
      const { file, id } = await target(input as { id: string; file?: string });
      return track(context, file, { ...callLabel('read', nameOf(file, id)), artboard: id }, async () => {
        const result = await read((await source(file)).store, id);
        if (!result.ok) throw new Error(`${result.message} (file "${file.fileName}")`);
        const { ok: _ok, ...rest } = result;
        return text({ ...rest, id: qualified(file, id), file: file.fileName });
      });
    }
  });

  editor.add({
    name: 'canvas_describe',
    description: text$.describe,
    input: INPUTS.describe,
    execute: async (input, context) => {
      const { root, maxNodes, maxDepth } = input as {
        id: string;
        file?: string;
        root?: string;
        maxNodes?: number;
        maxDepth?: number;
      };
      const { file, id } = await target(input as { id: string; file?: string });
      const call: Call = {
        ...callLabel('describe', nameOf(file, id)),
        artboard: id,
        ...(root ? { target: { nodeId: root } } : {})
      };
      return track(context, file, call, async () => {
        const document = await (await source(file)).store.get(id);
        if (!document)
          throw new Error(`No artboard "${id}" in the file "${file.fileName}". List them with canvas_list.`);
        const outline = describe(document.html, {
          ...(root ? { root } : {}),
          ...(maxNodes ? { maxNodes } : {}),
          ...(maxDepth !== undefined ? { maxDepth } : {})
        });
        const header = [
          `id: ${qualified(file, id)}`,
          `version: ${document.version}`,
          `editedBy: ${document.editedBy}`,
          `elements: ${outline.count}${outline.truncated ? ' (truncated)' : ''}`
        ].join('\n');
        return text(`${header}\n\n${outline.text}`);
      });
    }
  });

  editor.add({
    name: 'canvas_apply',
    description: text$.apply,
    input: INPUTS.apply,
    execute: async (input, context) => {
      const { baseVersion, operations } = input as {
        id: string;
        file?: string;
        baseVersion: string;
        operations: Operation[];
      };
      const { file, id } = await target(input as { id: string; file?: string });
      const { store } = await source(file);
      // A dry run on the current HTML names the element the cursor goes to before the write.
      const current = await store.get(id);
      const dry = current ? applyOperations(current.html, operations) : undefined;
      const applied = dry?.ok ? dry.applied : undefined;
      const call: Call = {
        action: 'edit',
        artboard: id,
        label: editLabel(operations, applied, nameOf(file, id)),
        ...(applied?.[0]?.nodeId ? { target: { nodeId: applied[0].nodeId } } : {})
      };
      const result = await track(
        context,
        file,
        call,
        () => apply(store, id, operations, { baseVersion }),
        (outcome) => ({ ok: outcome.status === 'ok' })
      );
      const warnings = result.status === 'ok' ? await reuse(file, addedHtml(operations)) : [];
      const written = result.status === 'ok' ? await store.get(id) : undefined;
      const checked = written ? await designCheck(file, [{ id, html: written.html }]) : [];
      return text({
        ...result,
        ...(warnings.length ? { warnings } : {}),
        ...(checked.length ? { designCheck: checked } : {})
      });
    }
  });

  editor.add({
    name: 'canvas_capture',
    description: text$.capture,
    input: INPUTS.capture,
    execute: async (input, context) => {
      const { rect, width } = input as {
        id: string;
        file?: string;
        rect?: { x: number; y: number; width: number; height: number };
        width?: number;
      };
      const { file, id } = await target(input as { id: string; file?: string });
      if (!file.get(id)) await file.sync(0);
      if (!file.get(id))
        throw new Error(`No artboard "${id}" in the file "${file.fileName}". List them with canvas_list.`);
      return track(context, file, { ...callLabel('capture', nameOf(file, id)), artboard: id }, async () => {
        const hub = await live(file, context?.sessionID);
        if (!hub.capabilities.capture) throw new Error('This Studio cannot capture images.');
        const image = await hub.capture(hubId(file.key, id), {
          ...(rect ? { rect } : {}),
          ...(width ? { width } : {})
        });
        return {
          content: [
            {
              type: 'file' as const,
              uri: `data:${image.mimeType};base64,${image.data}`,
              mime: image.mimeType,
              name: `${id.replace('/', '-')}.${image.mimeType.split('/')[1] ?? 'png'}`
            },
            { type: 'text' as const, text: `${qualified(file, id)}: ${image.width}x${image.height} px` }
          ]
        };
      });
    }
  });

  /** A file's comments: the Studio's when it shows the file, else the saved ones. */
  const commentsOf = async (file: Canvas) => {
    const hub = state.hub;
    if (hub && (await isLive(hub, file)) && hub.capabilities.comments) {
      return hub.comments().flatMap((comment) => {
        const documentId = localId(file.key, comment.documentId);
        return documentId === undefined ? [] : [{ ...comment, documentId }];
      });
    }
    return savedComments(await file.comments());
  };

  editor.add({
    name: 'canvas_comments',
    description: text$.comments,
    input: INPUTS.comments,
    execute: async (input, context) => {
      const {
        artboard,
        includeResolved,
        file: ref
      } = input as {
        artboard?: string;
        file?: string;
        includeResolved?: boolean;
      };
      const parts = artboard ? splitId(artboard) : undefined;
      const one = ref || parts?.file ? await fileFor(ref ?? parts?.file) : undefined;
      const call: Call =
        one && parts
          ? { ...callLabel('comments', nameOf(one, parts.id)), artboard: parts.id }
          : callLabel('comments');
      return track(context, one, call, async () => {
        await project.sync(0);
        const comments = [];
        for (const file of one ? [one] : project.files()) {
          for (const { documentId, ...comment } of await commentsOf(file)) {
            if (parts && documentId !== parts.id) continue;
            if (!includeResolved && comment.resolved) continue;
            comments.push({ artboard: qualified(file, documentId), ...comment });
          }
        }
        return text({ comments });
      });
    }
  });

  editor.add({
    name: 'canvas_reply_comment',
    description: text$.reply,
    input: INPUTS.reply,
    execute: async (input, context) => {
      const { commentId, body, file: ref } = input as { commentId: string; body: string; file?: string };
      let file = ref ? await fileFor(ref) : undefined;
      if (!file) {
        await project.sync(0);
        for (const candidate of project.files()) {
          if ((await commentsOf(candidate)).some((comment) => comment.id === commentId)) file = candidate;
        }
      }
      file ??= await defaultFile();
      const hub = await live(file, context?.sessionID);
      if (!hub.capabilities.comments) throw new Error('This Studio does not share comments.');
      // The cursor goes to the commented element.
      const comment = hub.comments().find((entry) => entry.id === commentId);
      const artboard = comment ? localId(file.key, comment.documentId) : undefined;
      const call: Call = {
        ...callLabel('reply'),
        ...(artboard !== undefined ? { artboard } : {}),
        ...(artboard !== undefined && comment?.nodeId ? { target: { nodeId: comment.nodeId } } : {})
      };
      return track(context, file, call, async () => {
        if (!(await hub.replyComment(commentId, body))) throw new Error(`No comment "${commentId}".`);
        return text('Replied.');
      });
    }
  });

  editor.add({
    name: 'canvas_components',
    description: text$.components,
    input: INPUTS.components,
    execute: async (_input, context) =>
      track(context, undefined, callLabel('components'), async () => {
        const list = await components();
        const file = project.file(COMPONENTS_FILE.slug);
        if (!file || !list.length) {
          return text(
            file
              ? `The canvas file "${file.fileName}" has no marked components yet: mark each one with data-component="<Name>" (uppercase first letter) and data-variant.`
              : 'This project has no "Components" canvas file yet. Build it from the code: canvas_create with file "Components" (see this tool\'s description).'
          );
        }
        return text({
          file: file.fileName,
          components: list.map((component) => ({
            name: component.name,
            variants: component.variants.map((variant) => ({
              variant: variant.variant,
              artboard: qualified(file, variant.artboard),
              bytes: variant.html.length,
              ...(variant.html.length > MAX_INSERT_HTML
                ? {
                    note: `Over the Studio's ${MAX_INSERT_HTML}-character insert limit: the user cannot insert it from the Insert panel.`
                  }
                : {}),
              html: variant.html
            }))
          }))
        });
      })
  });

  editor.add({
    name: 'canvas_design_context',
    description: text$.context,
    input: INPUTS.context,
    execute: async (_input, context) =>
      track(context, undefined, callLabel('context'), async () => {
        const brief = await findDesignContext(project.directory);
        const check = designOf(state);
        const detector = check.detector();
        const view = (summary: (typeof brief)['design']) =>
          summary
            ? {
                path: summary.path,
                sections: summary.sections,
                summary: summary.summary,
                ...(summary.truncated ? { truncated: true } : {})
              }
            : null;
        return text({
          design: view(brief.design),
          product: view(brief.product),
          guidance: briefLine(brief),
          skills: check.tools(project.directory),
          designCheck:
            check.setting === 'off' ? 'off' : detector ? `on (${detector})` : 'Impeccable not found'
        });
      })
  });
}
