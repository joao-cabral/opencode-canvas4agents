// The canvas tools of canvas4agents (`createCanvasTools` in canvas4agents/agent) registered with
// OpenCode: their names, descriptions and inputs as the core defines them, run per call with that
// call's session, so the Studio opens on the session whose agent asked (canvasEvent).
import { findDesignContext, type Project, toolProject } from '@canvas4agents/workspace';
import type { ToolContext, ToolEditor } from '@opencode/plugin/promise/tool';
import {
  type CanvasTool,
  type CanvasToolName,
  createCanvasTools,
  type ToolArtboard,
  type ToolFile,
  type ToolProject
} from 'canvas4agents/agent';
import type { Options } from './options.js';
import { activityOf, designOf, draftsOf, findingsOf, type Runtime } from './studio.js';

/** How the tools name the editor the user sees. */
export const EDITOR_NAME = 'the Studio panel';

/** How the agent can write a missing DESIGN.md. */
export const BRIEF_SETUP =
  'the craft-setup skill, or impeccable init and impeccable document, when installed';

/** The design check after writes: the core's own rules and Impeccable's (`design/detector.ts`). */
const CHECK =
  "The result lists design-check findings for the HTML just written (nested corners, emoji as icons, colored glows, placeholder content and stock phrases; contrast, text size and anti-patterns when Impeccable's detector is installed): fix them with canvas_apply, unless the brief or the user wants it so.";

/** What the plugin adds to the core's descriptions. */
export const NOTES: Partial<Record<CanvasToolName, string>> = {
  canvas_create: `The Studio panel opens on the canvas. ${CHECK}`,
  canvas_apply: CHECK,
  canvas_arrange:
    'The Studio panel shows the new layout. The user can also drag an artboard by its name there; their move arrives as a note in their next message.',
  canvas_export:
    "PNG, SVG, PDF and the animated formats need the Studio panel open, as canvas_capture does; HTML does not. Files the user exports from the Studio's Export menu go where they pick in the save dialog (Save as…) or to .canvas4agents/exports/ (In the project).",
  canvas_design_context:
    'It also says which design skills are installed (Craft, Impeccable) and whether the design check runs.'
};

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

/** The project's files as the core's tools take them, with the brief and the design tools found. */
function projectFor(deps: ToolDeps): ToolProject {
  const { state, project } = deps;
  return toolProject(project, {
    designContext: async () => {
      const check = designOf(state);
      const detector = check.detector();
      return {
        ...(await findDesignContext(project.directory)),
        extra: {
          skills: check.tools(project.directory),
          designCheck:
            check.setting === 'off'
              ? 'off'
              : `on (built-in rules${detector ? ` and ${detector}` : '; Impeccable not found'})`
        }
      };
    }
  });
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
    designCheck: (written) => designOf(state).check(deps.project.directory, written),
    designFindings: findingsOf(state),
    options: {
      proposals: deps.options?.proposals ?? 2,
      // `designCheck: "off"` turns off the core's rules too, not only the detector.
      builtInCheck: designOf(state).setting !== 'off',
      editorName: EDITOR_NAME,
      editorLink: 'none',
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
  for (const tool of canvasTools(deps, project)) {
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
        const update = result.isError ? undefined : deps.state.update?.tell();
        return toolResult(update ? { ...result, text: `${result.text}\n\n${update}` } : result, input);
      }
    } as ToolInfo);
  }
}
