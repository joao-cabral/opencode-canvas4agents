import { Rpc } from '@opencode/plugin/rpc';

/**
 * The plugin's RPC. The Desktop window calls it through `Server.RpcAsync('canvas4agents', ...)`,
 * and any client through `client.rpc(Canvas)`. Importable without loading the server part.
 */
export const Canvas = Rpc.define({
  id: 'canvas4agents',
  methods: {
    /** Where the studio and the live hub listen. */
    status: {
      input: { type: 'object', additionalProperties: false },
      output: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          hubPort: { type: 'number' },
          boards: { type: 'number' }
        },
        required: ['url', 'hubPort', 'boards'],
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
    /** A board was created; the window opens the studio on `url`. */
    board: {
      schema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          url: { type: 'string' }
        },
        required: ['id', 'title', 'url'],
        additionalProperties: false
      }
    }
  }
});
