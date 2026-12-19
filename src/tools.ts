// The canvas tools of canvas4agents (`createCanvasTools` in canvas4agents/agent) registered with
// OpenCode: their names, descriptions and inputs as the core defines them, run per call with that
// call's session, so the Studio opens on the session whose agent asked (canvasEvent).
import { fileKey, findDesignContext, type Project, toolProject } from '@canvas4agents/workspace';
import type { ToolContext, ToolEditor } from '@opencode/plugin/promise/tool';
import {
  type CanvasTool,
  type CanvasToolName,
  createCanvasTools,
  type ToolArtboard,
  type ToolFile,
  type ToolProject
} from 'canvas4agents/agent';
import { type ArtboardCheck, checkReport } from './design/check.js';
import type { Options } from './options.js';
import { activityOf, designKey, designOf, draftsOf, isShown, type Runtime } from './studio.js';

/** How the tools name the editor the user sees. */
export const EDITOR_NAME = 'the Studio panel';

/** How the agent can write a missing DESIGN.md. */
export const BRIEF_SETUP =
  'the craft-setup skill, or impeccable init and impeccable document, when installed';

/** The design check after writes (`design/detector.ts`). */
const CHECK =
  "When Impeccable's detector is installed, the result lists design-check findings (contrast, text size, anti-patterns) for the HTML just written: fix them with canvas_apply.";

/** What the plugin adds to the core's descriptions. */
export const NOTES: Partial<Record<CanvasToolName, string>> = {
  canvas_create: `The Studio panel opens on the canvas. ${CHECK}`,
  canvas_apply: CHECK,
  canvas_capture: "Opens the Studio panel (on the artboard's file) when it shows another.",
  canvas_reply_comment: "Opens the Studio panel on the comment's file when it shows another.",
  canvas_design_context:
    'It also says which design skills are installed (Craft, Impeccable) and whether the design check runs.'
};

/** The tools that need the live hub; without it they say why. */
const LIVE_TOOLS: readonly CanvasToolName[] = ['canvas_capture', 'canvas_reply_comment'];

export interface ToolDeps {
  readonly state: Runtime;
  /** The canvas files of the session's project folder. */
  readonly project: Project;
  /** Opens the Studio on `file` for `sessionID`, the session whose agent asked (canvasEvent). */
  readonly open: (file: ToolFile, artboards: readonly ToolArtboard[], sessionID?: string) => Promise<void>;
  /** Remembers the folder (plugin storage). */
  readonly remember: () => Promise<void>;
  readonly options?: Pick<Options, 'proposals'>;
}

/**
 * A project whose files are live only while the Studio shows this project. The Studio names its
 * live collections by file slug, the same in every project, so another folder's "main" would
 * otherwise read as this one's.
 */
export function scopedProject(project: ToolProject, shown: () => boolean): ToolProject {
  const cache = new WeakMap<ToolFile, ToolFile>();
  const wrap = (file: ToolFile): ToolFile => {
    let scoped = cache.get(file);
    if (!scoped) {
      scoped = Object.create(file, {
        liveCollection: { get: () => (shown() ? file.liveCollection : null), enumerable: true }
      }) as ToolFile;
      cache.set(file, scoped);
    }
    return scoped;
  };
  const create = project.createFile?.bind(project);
  return {
    ...project,
    files: async () => (await project.files()).map(wrap),
    file: async (ref) => {
      const file = await project.file(ref);
      return file ? wrap(file) : undefined;
    },
    ...(create ? { createFile: async (name: string) => wrap(await create(name)) } : {}),
    defaultFile: async () => wrap(await project.defaultFile())
  };
}

/** The project's files as the core's tools take them, with the brief and the design tools found. */
function projectFor(deps: ToolDeps): ToolProject {
  const { state, project } = deps;
  const files = toolProject(project, {
    designContext: async () => {
      const check = designOf(state);
      const detector = check.detector();
      return {
        ...(await findDesignContext(project.directory)),
        extra: {
          skills: check.tools(project.directory),
          designCheck:
            check.setting === 'off' ? 'off' : detector ? `on (${detector})` : 'Impeccable not found'
        }
      };
    }
  });
  return scopedProject(files, () => isShown(state, project));
}

/** The core's tools for one call (`sessionID` scopes the Studio it opens). */
export function canvasTools(deps: ToolDeps, project: ToolProject, sessionID?: string): CanvasTool[] {
  const { state } = deps;
  const activity = activityOf(state);
  const drafts = draftsOf(state);
  const key = deps.project.key;
  return createCanvasTools({
    project,
    ...(state.hub ? { live: state.hub } : {}),
    openEditor: (file, artboards) => deps.open(file, artboards ?? [], sessionID),
    onActivity: (event, call) => {
      if (call.session) activity.touch(key, call.session);
      activity.publish({ ...event, project: key });
    },
    onCreated: (call, file, artboards) => {
      if (call.id)
        drafts.created(
          call.id,
          artboards.map((artboard) => artboard.id),
          file.slug
        );
      void deps.remember().catch(() => {});
    },
    onCreateFailed: (call) => {
      if (call.id) drafts.failed(call.id, 'failed');
    },
    check: async (written) => {
      const checked = written.map((entry) => ({
        ...entry,
        key: designKey({ key: fileKey(deps.project.directory, entry.file.slug) }, entry.id)
      }));
      const results = await designOf(state).check(
        deps.project.directory,
        checked.map((entry) => ({ key: entry.key, name: entry.id, html: entry.html }))
      );
      if (!results) return [];
      return checkReport(
        checked.flatMap((entry) => {
          const check: ArtboardCheck | undefined = results.get(entry.key);
          return check ? [{ label: entry.label, check }] : [];
        })
      );
    },
    options: {
      proposals: deps.options?.proposals ?? 2,
      editorName: EDITOR_NAME,
      briefSetup: BRIEF_SETUP,
      notes: NOTES
    }
  });
}

/** A tool result as OpenCode takes it: text, and a capture as a `file` content with a `data:` URL. */
export function toolResult(result: Awaited<ReturnType<CanvasTool['run']>>, input: unknown) {
  if (!result.image) return { content: result.text };
  const { id } = (input ?? {}) as { id?: unknown };
  const base = String(id ?? 'artboard').replace(/[/:]/g, '-');
  const { image } = result;
  return {
    content: [
      {
        type: 'file' as const,
        uri: `data:${image.mimeType};base64,${image.data}`,
        mime: image.mimeType,
        name: `${base}.${image.mimeType.split('/')[1] ?? 'png'}`
      },
      { type: 'text' as const, text: result.text }
    ]
  };
}

type ToolInfo = Parameters<ToolEditor['add']>[0];

/** Adds the canvas tools to the session's tool set. */
export function addTools(editor: ToolEditor, deps: ToolDeps): void {
  const project = projectFor(deps);
  const tools = canvasTools(deps, project);
  const names = new Set(tools.map((tool) => tool.name));
  for (const tool of tools) {
    editor.add({
      name: tool.name,
      description: tool.description,
      input: tool.input as ToolInfo['input'],
      // Under Code Mode a catalog tool's input is JavaScript, so canvas_create's never streams.
      ...(tool.streamsInput ? { options: { codemode: false } } : {}),
      execute: async (input: unknown, context: ToolContext) => {
        const call = canvasTools(deps, project, context?.sessionID).find((entry) => entry.name === tool.name);
        if (!call) throw new Error(`No tool ${tool.name}.`);
        const result = await call.run(input, {
          ...(context?.id ? { id: String(context.id) } : {}),
          ...(context?.sessionID ? { session: String(context.sessionID) } : {})
        });
        return toolResult(result, input);
      }
    } as ToolInfo);
  }
  // Without the live hub the core leaves these out; they keep their names and say why.
  for (const name of LIVE_TOOLS) {
    if (names.has(name)) continue;
    editor.add({
      name,
      description: NOTES[name] ?? '',
      input: { type: 'object', properties: {}, additionalProperties: true },
      execute: async () => {
        throw new Error(
          `The live connection to the Studio is not running: ${deps.state.hubError ?? 'unknown error'}.`
        );
      }
    } as ToolInfo);
  }
}
