import { Plugin } from '@opencode/plugin';
import { isUntested, TESTED_UP_TO } from './host/compat.js';
import { DIRECTORIES_KEY, PLUGIN_ID } from './host/server.js';
import { parseOptions } from './options.js';
import { Canvas } from './rpc.js';
import { runtime, startStudio, studioUrl } from './studio.js';

const TOOL_DESCRIPTION = [
  'Create a board of 2 to 4 HTML variations of a page or component, shown side by side in the',
  'canvas4agents studio so the user can compare them, select elements and pick one.',
  'Each variation is a complete, self-contained HTML document (inline CSS, no external files).',
  "After calling it, stop and wait: the user's choice or selected elements arrive in their next message."
].join(' ');

const TOOL_INPUT = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short board title' },
    variants: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short variation name, such as minimal or bold' },
          html: { type: 'string', description: 'Full HTML document' }
        },
        required: ['name', 'html'],
        additionalProperties: false
      }
    }
  },
  required: ['title', 'variants'],
  additionalProperties: false
} as const;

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
    await startStudio(state, log);

    const rpc = await ctx.rpc.register(Canvas, {
      status: async () => ({
        url: studioUrl(state),
        hubPort: state.hub?.port ?? 0,
        boards: state.store.size
      }),
      take: async () => ({ messages: state.inbox.splice(0) })
    });

    const tools = await ctx.tool.transform((editor) => {
      editor.add({
        name: 'canvas_create_board',
        description: TOOL_DESCRIPTION,
        input: TOOL_INPUT,
        execute: async (input) => {
          const { title, variants } = input as {
            title: string;
            variants: { name: string; html: string }[];
          };
          const board = await state.store.create(ctx.location.directory, title, variants);
          await remember(ctx.location.directory);
          const url = studioUrl(state, board.id);
          await rpc.events.emit('board', { id: board.id, title, url });
          return {
            content: [
              `Board "${title}" (${board.id}) with ${board.variants.length} variations: ${board.variants.join(', ')}.`,
              `Files: ${options.designs}/${board.id}/<variation>.html.`,
              `The user sees it in the canvas4agents studio (${url}). Wait for their choice.`
            ].join(' ')
          };
        }
      });
    });

    /** Adds `directory` to the folders whose boards every load lists. */
    async function remember(directory: string): Promise<string[]> {
      const stored = ((await ctx.storage.get(DIRECTORIES_KEY)) as string[] | undefined) ?? [];
      if (stored.includes(directory)) return stored;
      const next = [...stored, directory];
      await ctx.storage.set(DIRECTORIES_KEY, next);
      return next;
    }

    const directories = (await state.store.has(ctx.location.directory))
      ? await remember(ctx.location.directory)
      : (((await ctx.storage.get(DIRECTORIES_KEY)) as string[] | undefined) ?? []);
    for (const directory of directories) await state.store.load(directory);

    return async () => {
      await tools.dispose();
      await rpc.dispose();
    };
  }
});
