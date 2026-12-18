// An incremental, tolerant JSON reader: feed it the text of a tool's input as it streams and read
// what is there so far at any moment, including strings that are still open. It never throws: on
// text that is not JSON it stops and keeps what it had. Each character is read once over all
// `push` calls, so reading a 100 KB input in small chunks stays linear.

export type PartialNode =
  | { kind: 'object'; entries: Map<string, PartialNode>; done: boolean }
  | { kind: 'array'; items: PartialNode[]; done: boolean }
  | { kind: 'string'; value: string; done: boolean }
  | { kind: 'number'; value: number | undefined; done: boolean }
  | { kind: 'literal'; value: boolean | null | undefined; done: boolean };

type Container = Extract<PartialNode, { kind: 'object' | 'array' }>;

/** What the reader expects next inside the innermost container. */
type Expect = 'value' | 'key' | 'colon' | 'comma' | 'end';

interface Frame {
  node: Container;
  expect: Expect;
  /** Object frames: the key whose value comes next. */
  key?: string;
}

/** A string value (`node`) or an object key (no node, the text goes to `key`). */
interface StringToken {
  kind: 'string';
  node: { value: string; done: boolean } | undefined;
  key: string;
  escape: string;
}

type Token =
  | StringToken
  | { kind: 'number'; node: Extract<PartialNode, { kind: 'number' }>; text: string }
  | { kind: 'literal'; node: Extract<PartialNode, { kind: 'literal' }>; text: string };

const LITERALS: Record<string, boolean | null> = { true: true, false: false, null: null };
const WHITESPACE = /[ \t\n\r]/;
const NUMBER_CHAR = /[-+0-9.eE]/;

export class PartialJsonReader {
  #root: PartialNode | undefined;
  #stack: Frame[] = [];
  /** The string, number or literal being read, if any. */
  #token: Token | undefined;
  #failed = false;
  #length = 0;

  /** The value read so far; undefined before the first value starts. */
  get root(): PartialNode | undefined {
    return this.#root;
  }

  /** The text was not JSON; nothing after the error was read. */
  get failed(): boolean {
    return this.#failed;
  }

  /** Characters pushed so far. */
  get length(): number {
    return this.#length;
  }

  push(chunk: string): void {
    this.#length += chunk.length;
    let i = 0;
    while (i < chunk.length && !this.#failed) {
      const token = this.#token;
      if (token?.kind === 'string') {
        i = this.#readString(chunk, i);
        continue;
      }
      const char = chunk[i] as string;
      if (token) {
        // A number or literal ends at the first character that cannot continue it.
        const continues = token.kind === 'number' ? NUMBER_CHAR.test(char) : /[a-z]/.test(char);
        if (continues) {
          token.text += char;
          this.#updateToken();
          i++;
          continue;
        }
        this.#finishToken();
        if (this.#failed) break;
      }
      this.#readStructure(char);
      i++;
    }
  }

  /** Reads string characters from `start`; returns where it stopped. */
  #readString(chunk: string, start: number): number {
    const token = this.#token as StringToken;
    let i = start;
    while (i < chunk.length) {
      if (token.escape) {
        token.escape += chunk[i];
        i++;
        const decoded = decodeEscape(token.escape);
        if (decoded === null) {
          this.#failed = true;
          return chunk.length;
        }
        if (decoded !== undefined) {
          this.#appendString(token, decoded);
          token.escape = '';
        }
        continue;
      }
      // The longest run without a quote or a backslash goes in at once.
      let end = i;
      while (end < chunk.length && chunk[end] !== '"' && chunk[end] !== '\\') end++;
      if (end > i) this.#appendString(token, chunk.slice(i, end));
      i = end;
      if (i >= chunk.length) break;
      if (chunk[i] === '\\') {
        token.escape = '\\';
        i++;
        continue;
      }
      // The closing quote.
      i++;
      this.#token = undefined;
      if (token.node) {
        token.node.done = true;
        this.#afterValue();
      } else {
        const frame = this.#stack.at(-1);
        if (frame) {
          frame.key = token.key;
          frame.expect = 'colon';
        }
      }
      break;
    }
    return i;
  }

  #appendString(token: StringToken, text: string) {
    if (token.node) token.node.value += text;
    else token.key += text;
  }

  #readStructure(char: string) {
    if (WHITESPACE.test(char)) return;
    const frame = this.#stack.at(-1);
    if (!frame) {
      if (this.#root) return this.#fail();
      return this.#startValue(char);
    }
    switch (frame.expect) {
      case 'value':
        if (char === ']' && frame.node.kind === 'array' && frame.node.items.length === 0)
          return this.#close();
        return this.#startValue(char);
      case 'key':
        if (char === '"') {
          this.#token = { kind: 'string', node: undefined, key: '', escape: '' };
          return;
        }
        if (char === '}' && frame.node.kind === 'object' && frame.node.entries.size === 0)
          return this.#close();
        return this.#fail();
      case 'colon':
        if (char !== ':') return this.#fail();
        frame.expect = 'value';
        return;
      case 'comma':
        if (char === ',') {
          frame.expect = frame.node.kind === 'object' ? 'key' : 'value';
          return;
        }
        if ((char === '}' && frame.node.kind === 'object') || (char === ']' && frame.node.kind === 'array'))
          return this.#close();
        return this.#fail();
      case 'end':
        return this.#fail();
    }
  }

  #startValue(char: string) {
    let node: PartialNode;
    if (char === '{') node = { kind: 'object', entries: new Map(), done: false };
    else if (char === '[') node = { kind: 'array', items: [], done: false };
    else if (char === '"') node = { kind: 'string', value: '', done: false };
    else if (char === '-' || (char >= '0' && char <= '9'))
      node = { kind: 'number', value: undefined, done: false };
    else if (char === 't' || char === 'f' || char === 'n')
      node = { kind: 'literal', value: undefined, done: false };
    else return this.#fail();

    this.#attach(node);
    if (node.kind === 'object' || node.kind === 'array') {
      this.#stack.push({ node, expect: node.kind === 'object' ? 'key' : 'value' });
    } else if (node.kind === 'string') {
      this.#token = { kind: 'string', node, key: '', escape: '' };
    } else if (node.kind === 'number') {
      this.#token = { kind: 'number', node, text: char };
      this.#updateToken();
    } else {
      this.#token = { kind: 'literal', node, text: char };
    }
  }

  #attach(node: PartialNode) {
    const frame = this.#stack.at(-1);
    if (!frame) {
      this.#root = node;
      return;
    }
    if (frame.node.kind === 'array') frame.node.items.push(node);
    else frame.node.entries.set(frame.key ?? '', node);
  }

  /** Keeps a number's value current while it is read (the last complete prefix). */
  #updateToken() {
    const token = this.#token;
    if (token?.kind !== 'number') return;
    const value = Number(token.text);
    if (Number.isFinite(value)) token.node.value = value;
  }

  #finishToken() {
    const token = this.#token;
    this.#token = undefined;
    if (token?.kind === 'number') {
      const value = Number(token.text);
      if (!Number.isFinite(value)) return this.#fail();
      token.node.value = value;
      token.node.done = true;
    } else if (token?.kind === 'literal') {
      if (!(token.text in LITERALS)) return this.#fail();
      token.node.value = LITERALS[token.text] ?? null;
      token.node.done = true;
    }
    this.#afterValue();
  }

  #afterValue() {
    const frame = this.#stack.at(-1);
    if (frame) frame.expect = 'comma';
  }

  #close() {
    const frame = this.#stack.pop();
    if (frame) frame.node.done = true;
    this.#afterValue();
  }

  #fail() {
    this.#failed = true;
  }
}

/**
 * Decodes an escape sequence that starts with a backslash: the text, undefined while it needs
 * more characters, or null when it is not a JSON escape.
 */
function decodeEscape(sequence: string): string | undefined | null {
  if (sequence.length < 2) return undefined;
  const kind = sequence[1];
  const simple: Record<string, string> = {
    '"': '"',
    '\\': '\\',
    '/': '/',
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t'
  };
  if (kind !== 'u') return kind !== undefined && kind in simple ? (simple[kind] as string) : null;
  if (sequence.length < 6) return /^\\u[0-9a-fA-F]*$/.test(sequence) ? undefined : null;
  const code = sequence.slice(2, 6);
  // Surrogate halves are added one by one; a pair is whole once both are in.
  return /^[0-9a-fA-F]{4}$/.test(code) ? String.fromCharCode(Number.parseInt(code, 16)) : null;
}

/** One artboard of a canvas_create input as read so far. */
export interface DraftArtboard {
  /** Once the name string is complete. */
  readonly name?: string;
  /** Once the width number is complete. */
  readonly width?: number;
  readonly html: string;
  /** The html string is complete. */
  readonly done: boolean;
}

export interface DraftInput {
  /** Once the group string is complete. */
  readonly group?: string;
  /** The canvas file named in the input, once its string is complete. */
  readonly file?: string;
  readonly artboards: readonly DraftArtboard[];
}

/** The canvas_create input (`{ file?, group?, artboards: [{ name, html, width? }] }`) read so far. */
export function draftInput(root: PartialNode | undefined): DraftInput {
  if (root?.kind !== 'object') return { artboards: [] };
  const group = root.entries.get('group');
  const file = root.entries.get('file');
  const list = root.entries.get('artboards');
  const artboards = (list?.kind === 'array' ? list.items : []).flatMap((item): DraftArtboard[] => {
    if (item.kind !== 'object') return [];
    const name = item.entries.get('name');
    const html = item.entries.get('html');
    const width = item.entries.get('width');
    return [
      {
        ...(name?.kind === 'string' && name.done && name.value.trim() ? { name: name.value.trim() } : {}),
        ...(width?.kind === 'number' && width.done && width.value !== undefined
          ? { width: width.value }
          : {}),
        html: html?.kind === 'string' ? html.value : '',
        done: html?.kind === 'string' && html.done
      }
    ];
  });
  return {
    ...(group?.kind === 'string' && group.done && group.value.trim() ? { group: group.value.trim() } : {}),
    ...(file?.kind === 'string' && file.done && file.value.trim() ? { file: file.value.trim() } : {}),
    artboards
  };
}
