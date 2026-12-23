import { Rpc } from '@opencode/plugin/rpc';

/**
 * The plugin's RPC. The Desktop window calls it through `Server.RpcAsync('canvas4agents', ...)`,
 * and any client through `client.rpc(Canvas)`. Importable without loading the server part.
 */
export const Canvas = Rpc.define({
  id: 'canvas4agents',
  methods: {
    /**
     * Where the studio and the live hub listen, and the canvas to show: the one of `directory`
     * (the folder of the session on screen), else the most recently changed canvas with
     * artboards, else this Location's. `url` is that canvas's panel address (`/p/<token>/`), which
     * reaches that project only. `review` is the origin of the review service while Share is on:
     * the window opens its pages in the browser.
     */
    status: {
      input: {
        type: 'object',
        properties: { directory: { type: 'string' } },
        additionalProperties: false
      },
      output: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          url: { type: 'string' },
          hubPort: { type: 'number' },
          artboards: { type: 'number' },
          review: { type: 'string' }
        },
        required: ['key', 'url', 'hubPort', 'artboards'],
        additionalProperties: false
      }
    },
    /**
     * What the window lists of the canvas of `directory` (else the one `status` would show) for
     * its `@` mentions, the pill above the chat and the artboard picker (src/overview.ts).
     */
    index: {
      input: {
        type: 'object',
        properties: { directory: { type: 'string' } },
        additionalProperties: false
      },
      output: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          name: { type: 'string' },
          directory: { type: 'string' },
          file: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: { slug: { type: 'string' }, name: { type: 'string' }, count: { type: 'number' } },
              required: ['slug', 'name', 'count'],
              additionalProperties: false
            }
          },
          artboards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                file: { type: 'string' },
                group: { type: 'string' }
              },
              required: ['id', 'name', 'file'],
              additionalProperties: false
            }
          },
          components: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                variant: { type: 'string' },
                artboard: { type: 'string' },
                html: { type: 'string' }
              },
              required: ['name', 'variant', 'artboard', 'html'],
              additionalProperties: false
            }
          },
          busy: { type: 'boolean' }
        },
        required: ['key', 'name', 'directory', 'file', 'files', 'artboards', 'components', 'busy'],
        additionalProperties: false
      }
    },
    /** Takes the studio's queued messages (JSON strings), oldest first. */
    take: {
      input: { type: 'object', additionalProperties: false },
      output: {
        type: 'object',
        properties: { messages: { type: 'array', items: { type: 'string' } } },
        required: ['messages'],
        additionalProperties: false
      }
    }
  },
  events: {
    /**
     * Artboards were created, or a tool needs the studio on a canvas: the window opens the studio
     * on `url` when `sessionID` (the session whose agent did it) is the one on screen. Without
     * `sessionID` (an older server part) the window opens it as before.
     */
    canvas: {
      schema: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          name: { type: 'string' },
          url: { type: 'string' },
          artboards: { type: 'array', items: { type: 'string' } },
          sessionID: { type: 'string' },
          directory: { type: 'string' }
        },
        required: ['key', 'name', 'url', 'artboards'],
        additionalProperties: false
      }
    },
    /**
     * The canvas of this Location changed (the agent wrote, or a turn that used it started or
     * ended): the window reads its `index` again.
     */
    changed: {
      schema: {
        type: 'object',
        properties: { key: { type: 'string' }, busy: { type: 'boolean' } },
        required: ['key', 'busy'],
        additionalProperties: false
      }
    }
  }
});
