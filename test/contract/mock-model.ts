// A local OpenAI-compatible chat model for contract tests: it answers each turn that offers the
// canvas_create tool with one call of it, streaming the arguments in small chunks, and every other
// request (the turn after the tool result, title generation) with a short text. No paid model, no
// network beyond loopback.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockModel {
  /** Config for the host: the `mock` provider with model `m`, as the default model. */
  readonly config: Record<string, unknown>;
  close(): Promise<void>;
}

/** A canvas_create call's raw JSON arguments, and how long the model waits before each chunk. */
export interface MockCall {
  readonly args: string;
  readonly delayMs?: number;
}

/** Each turn that offers canvas_create gets the next of `calls` as its input. */
export async function startMockModel(calls: readonly MockCall[], chunk = 9): Promise<MockModel> {
  const queue = [...calls];
  let count = 0;
  const server: Server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const request = JSON.parse(body || '{}') as {
      messages?: { role?: string }[];
      tools?: { function?: { name?: string } }[];
    };
    const last = request.messages?.at(-1)?.role;
    const offered = request.tools?.some((tool) => tool.function?.name === 'canvas_create');
    const next = offered && last === 'user' ? queue.shift() : undefined;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta: unknown, finish: string | null = null) =>
      res.write(
        `data: ${JSON.stringify({ id: 'chunk', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      );
    if (next !== undefined) {
      const { args, delayMs = 15 } = next;
      const id = `call_contract_${++count}`;
      send({
        role: 'assistant',
        content: null,
        tool_calls: [{ index: 0, id, type: 'function', function: { name: 'canvas_create', arguments: '' } }]
      });
      for (let i = 0; i < args.length && !res.destroyed; i += chunk) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        send({ tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + chunk) } }] });
      }
      send({}, 'tool_calls');
    } else {
      send({ role: 'assistant', content: 'Done.' });
      send({}, 'stop');
    }
    res.write(
      `data: ${JSON.stringify({ id: 'chunk', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`
    );
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    config: {
      providers: {
        mock: {
          name: 'Mock',
          package: '@ai-sdk/openai-compatible',
          settings: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'contract' },
          models: { m: { name: 'M', capabilities: { tools: true, input: ['text'], output: ['text'] } } }
        }
      },
      model: 'mock/m'
    },
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
}
