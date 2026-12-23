import { fileURLToPath } from 'node:url';
import { indexChanges, projectIndex } from '@canvas4agents/workspace';
import { Plugin } from '@opencode/plugin';
import { CREATE_TOOL } from 'canvas4agents/agent';
import { loadSkill, type SkillFile } from './design/skills.js';
import { isUntested, TESTED_UP_TO } from './host/compat.js';
import { ABORTED, DIRECTORIES_KEY, DRAFT_EVENTS, PLUGIN_ID, SKILL_ID, TURN_EVENTS } from './host/server.js';
import { parseOptions } from './options.js';
import { CHANGED_DELAY_MS, canvasEvent } from './overview.js';
import { configureReview } from './review.js';
import { Canvas as CanvasRpc } from './rpc.js';
import {
  activityOf,
  canvasFor,
  designOf,
  draftsOf,
  runtime,
  SKILL_FILE,
  startStudio,
  studioUrl
} from './studio.js';
import { addTools } from './tools.js';
import { checksUpdates, pluginUpdate, updateFile, versionAt } from './update.js';

type SessionID = Parameters<Plugin.Context['session']['interrupt']>[0]['sessionID'];

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const log = (message: string) => console.error(`[${PLUGIN_ID}] ${message}`);
    const { options, warnings } = parseOptions(ctx.options);
    for (const warning of warnings) log(warning);
    if (isUntested(ctx.app.version)) {
      log(`OpenCode ${ctx.app.version} is newer than the tested ${TESTED_UP_TO}; report problems`);
    }

    const state = runtime(options.designs);
    designOf(state).configure(options.designCheck, log);
    if (!checksUpdates(options.updateCheck, fileURLToPath(import.meta.url), process.env)) {
      delete state.update;
      delete state.updateFor;
    } else {
      const version = versionAt(fileURLToPath(new URL('../', import.meta.url)));
      // Kept over a reload of the same version, so the agent does not tell about it again.
      if (!state.update || state.updateFor !== version) {
        state.update = pluginUpdate({ current: version, file: updateFile() });
        state.updateFor = version;
      }
    }
    configureReview(state, process.env, log);
    await startStudio(state, log);
    const canvas = state.workspace.open(ctx.location.directory);

    const rpc = await ctx.rpc.register(CanvasRpc, {
      status: async (input) => {
        const { directory } = (input ?? {}) as { directory?: string };
        const shown = await canvasFor(state, directory, canvas);
        const file = shown.file(shown.defaultSlug());
        await file?.sync();
        return {
          key: shown.key,
          url: studioUrl(state, shown.key),
          hubPort: state.hub?.port ?? 0,
          artboards: file?.list().length ?? 0,
          ...(state.review ? { review: state.review.origin } : {})
        };
      },
      index: async (input) => {
        const { directory } = (input ?? {}) as { directory?: string };
        const shown = await canvasFor(state, directory, canvas);
        const live = state.hub?.forProject(shown.key).shown;
        return projectIndex(shown, {
          ...(live ? { shown: live } : {}),
          busy: activityOf(state).status(shown.key).busy
        });
      },
      take: async () => ({ messages: state.inbox.splice(0) })
    });

    /** Adds this folder to the ones whose canvases every load lists. */
    async function remember(): Promise<string[]> {
      const stored = ((await ctx.storage.get(DIRECTORIES_KEY)) as string[] | undefined) ?? [];
      if (stored.includes(canvas.directory)) return stored;
      const next = [...stored, canvas.directory];
      await ctx.storage.set(DIRECTORIES_KEY, next);
      return next;
    }

    const tools = await ctx.tool.transform((editor) => {
      addTools(editor, {
        state,
        project: canvas,
        options,
        remember: async () => {
          await remember();
        },
        open: async (file, artboards = [], sessionID) => {
          await rpc.events.emit(
            'canvas',
            canvasEvent(canvas, studioUrl(state, canvas.key, file.slug), artboards, sessionID)
          );
        }
      });
    });

    // The design skill: when to read DESIGN.md, and how Craft and Impeccable map to the canvas.
    const skill = await loadSkill(SKILL_FILE).catch((error: unknown) => {
      log(`skill not loaded: ${String(error)}`);
      return undefined;
    });
    const skills = skill
      ? await addSkill(ctx, skill).catch((error: unknown) => {
          log(`skill not added: ${String(error)}`);
          return undefined;
        })
      : undefined;

    // The Studio shows when an agent turn that used this canvas runs, and can stop it, and draws
    // the artboards of a canvas_create call while the model writes them (drafts.ts).
    const activity = activityOf(state);
    const drafts = draftsOf(state);
    /** This instance, as the owner of the calls whose start it saw first. */
    const owner = Symbol(ctx.location.directory);
    const unstop = activity.setStopper(canvas.key, async (sessionID) => {
      const result = await ctx.session.interrupt({ sessionID: sessionID as SessionID });
      return result.interrupted;
    });
    // The window's index of this canvas (mentions, the pill above the chat) follows what the agent
    // does here: an artboard written, a turn that used the canvas started or ended.
    let changing: ReturnType<typeof setTimeout> | undefined;
    const offChanged = activity.subscribe(canvas.key, (message) => {
      if (!indexChanges(message) || changing) return;
      changing = setTimeout(() => {
        changing = undefined;
        void rpc.events
          .emit('changed', { key: canvas.key, busy: activity.status(canvas.key).busy })
          .catch(() => {});
      }, CHANGED_DELAY_MS);
    });
    const turns = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: [...TURN_EVENTS, ...DRAFT_EVENTS],
          signal: turns.signal
        })) {
          switch (event.type) {
            case 'session.execution.started':
              activity.execution(event.data.sessionID, true);
              break;
            case 'session.execution.succeeded':
            case 'session.execution.failed':
            case 'session.execution.interrupted':
              activity.execution(event.data.sessionID, false);
              drafts.turnEnded(event.data.sessionID, event.type === 'session.execution.interrupted');
              break;
            case 'session.tool.input.started': {
              if (event.data.name !== CREATE_TOOL) break;
              const directory = event.location?.directory ?? ctx.location.directory;
              const target = state.workspace.open(directory);
              const call = { call: event.data.id, project: target.key, session: event.data.sessionID };
              if (!drafts.start(owner, call)) break;
              activity.touch(target.key, event.data.sessionID);
              // The window opens the Studio on the canvas now, not once the page is written.
              if (target === canvas) {
                void rpc.events
                  .emit('canvas', canvasEvent(canvas, studioUrl(state, canvas.key), [], event.data.sessionID))
                  .catch(() => {});
              }
              break;
            }
            case 'session.tool.input.delta':
              drafts.append(owner, event.data.id, event.data.delta);
              break;
            case 'session.tool.input.ended':
              drafts.ended(owner, event.data.id, event.data.text);
              break;
            case 'session.tool.called':
              drafts.called(owner, event.data.id);
              break;
            case 'session.tool.success':
              drafts.succeeded(event.data.id);
              break;
            case 'session.tool.failed':
              drafts.failed(event.data.id, event.data.error.type === ABORTED ? 'interrupted' : 'failed');
              break;
          }
        }
      } catch (error) {
        if (!turns.signal.aborted) log(`turn events stopped: ${String(error)}`);
      }
    })();

    const directories = (await canvas.exists())
      ? await remember()
      : (((await ctx.storage.get(DIRECTORIES_KEY)) as string[] | undefined) ?? []);
    // Folders whose artboards were all deleted are forgotten.
    const kept: string[] = [];
    for (const directory of directories) {
      if (await state.workspace.open(directory).exists()) kept.push(directory);
    }
    if (kept.length !== directories.length) await ctx.storage.set(DIRECTORIES_KEY, kept);

    return async () => {
      turns.abort();
      unstop();
      offChanged();
      clearTimeout(changing);
      await tools.dispose();
      await skills?.dispose();
      await rpc.dispose();
    };
  }
});

/** Adds the shipped skill unless OpenCode already found one with its id in a skills folder. */
function addSkill(ctx: Plugin.Context, skill: SkillFile) {
  return ctx.skill.transform((editor) => {
    if (editor.get(SKILL_ID)) return;
    editor.add({
      id: SKILL_ID,
      name: skill.name,
      description: skill.description,
      path: skill.path,
      content: skill.content
    } as Parameters<typeof editor.add>[0]);
  });
}
