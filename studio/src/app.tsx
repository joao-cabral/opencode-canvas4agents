import {
  ArtboardCanvas,
  type CanvasComment,
  CanvasHostProvider,
  CommentsPanel,
  createCanvasCopy,
  Inspector,
  LayersPanel,
  PrototypeView,
  SidePanel,
  useAgentSession,
  useCanvasEditor,
  useLocalComments
} from 'canvas4agents/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentEvent } from './agent-events.js';
import { AgentPresence } from './agent-presence.js';
import {
  type CanvasState,
  createFile,
  deleteFile,
  getComments,
  getComponents,
  getState,
  keepProposal,
  openFile,
  renameFile,
  restoreProposals,
  type StudioState,
  saveComments
} from './api.js';
import { ARTBOARD_FLOOR_HEAD } from './artboard-floor.js';
import { type ArtboardSwitcherProps, CanvasPill } from './artboard-switcher.js';
import { activity, post, watchActivity } from './bridge.js';
import { ActionsPill, EmptyPill, type Status, StatusLine, ToolbarHistoryStyle } from './canvas-chrome.js';
import { ColorPicker } from './color-picker.js';
import { type DesignCommand, DesignMenu, FindingsBadge } from './design-menu.js';
import { useDotGrid } from './dot-grid.js';
import type { Draft } from './drafts.js';
import { elementAt } from './element.js';
import { claimZoom, onHostMessage, zoomKey } from './host-messages.js';
import { KeepDialog, type KeepRequest, siblingsOf } from './keep-proposal.js';
import {
  LIBRARY_INSERTABLES,
  LIBRARY_KEY,
  LibraryButton,
  type LibraryKeys,
  LibraryPanel,
  LibraryToolbarStyle,
  type ProjectLibrary,
  projectInsertables
} from './library-panel.js';
import { PageHeader, PageModeStyle, useViewMode } from './page-view.js';
import { INSERT_LIMIT, projectItems } from './project-components.js';
import { SelectionChat } from './selection-chat.js';
import { printable, useStudioKeys } from './studio-keys.js';
import { hubId, localId, useCanvasFiles } from './use-canvas-files.js';
import { onPageZoomStep, zoomCanvasBy } from './zoom-input.js';

const ASSISTANT = { name: 'Agent' };
const POLL_MS = 1000;
const COMMENTS_SAVE_DELAY_MS = 500;
/** Bridge options for every artboard; stable, as the editor asks. */
const BRIDGE = { baseHead: ARTBOARD_FLOOR_HEAD };
const EMPTY_HINT =
  'No artboards yet. Ask the agent for a page or a component, or for a few variations of one.';
/** Actions in another file that bring the Studio there: it needs to show that file. */
const FOLLOWED: ReadonlySet<AgentEvent['action']> = new Set(['capture', 'reply']);
/** One "the agent works in another file" notice per file at most this often. */
const NOTICE_MS = 8000;
const NO_PROJECT: ProjectLibrary = { items: [], file: null, loaded: false, limit: INSERT_LIMIT };
/** The selection goes to the window once it held this long (a drag selects many on the way). */
const SELECTION_DELAY_MS = 150;
/** The selected element's HTML the window gets, as much as its notes keep (gui/notes.js). */
const SELECTION_HTML_LIMIT = 4000;
const NO_SELECTION = {
  type: 'selection',
  canvas: '',
  file: '',
  artboard: null,
  name: '',
  nodeId: '',
  tag: '',
  selector: '',
  html: ''
} as const;

/** Sets query parameters of this page and of the shell around it (page-zoom.ts). */
function replaceQuery(update: (params: URLSearchParams) => void) {
  for (const target of new Set([window, window.top ?? window])) {
    try {
      const { pathname, search } = target.location;
      const params = new URLSearchParams(search);
      update(params);
      target.history.replaceState(null, '', `${pathname}?${params.toString()}`);
    } catch {}
  }
}

export function App() {
  const [state, setState] = useState<StudioState>();
  const [error, setError] = useState<string>();
  const [key, setKey] = useState(() => new URLSearchParams(location.search).get('canvas'));
  const [file, setFile] = useState(() => new URLSearchParams(location.search).get('file'));
  /** Lives here: a status (such as Undo) outlasts a switch of file, for the rest of its time. */
  const [status, setStatusEntry] = useState<{ value: Status; at: number }>();
  const setStatus = useCallback(
    (value: Status | undefined) =>
      setStatusEntry(value === undefined ? undefined : { value, at: Date.now() }),
    []
  );

  useEffect(() => watchActivity(), []);

  // The canvas follows the folder of the session on screen (gui/init.js sends its key); the file
  // is the one that folder showed last.
  useEffect(
    () =>
      onHostMessage((message) => {
        if (message.type !== 'canvas' || !/^[0-9a-f]{12}$/.test(message.key)) return;
        setKey(message.key);
        setFile(null);
        // The shell's address too, so the embed reloads on this canvas.
        replaceQuery((params) => {
          params.set('canvas', message.key);
          params.delete('file');
        });
      }),
    []
  );

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      try {
        const next = await getState(key, file);
        if (!stopped) setState(next);
        setError(undefined);
      } catch (cause) {
        setError(String(cause));
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [key, file]);

  const canvas = state?.canvases.find((entry) => entry.key === key) ?? state?.canvases[0];

  /** Shows another file of the project and tells the server (the agent's default file). */
  const switchFile = useCallback((project: string, slug: string) => {
    setKey(project);
    setFile(slug);
    replaceQuery((params) => {
      params.set('canvas', project);
      params.set('file', slug);
    });
    void openFile(project, slug).catch(() => {});
  }, []);

  if (!state || !canvas) {
    return (
      <div className="studio-blank">
        <p className="studio-hint">
          {error ? `The studio server did not answer: ${error}` : state ? EMPTY_HINT : ''}
        </p>
      </div>
    );
  }
  return (
    <CanvasLoader
      canvas={canvas}
      hubPort={state.hubPort}
      key={canvas.file.key}
      onStatus={setStatus}
      onSwitchFile={(slug) => switchFile(canvas.key, slug)}
      status={status}
    />
  );
}

type CanvasProps = {
  canvas: CanvasState;
  hubPort: number | null;
  status: { value: Status; at: number } | undefined;
  onStatus: (status: Status | undefined) => void;
  onSwitchFile: (slug: string) => void;
};

/** Loads the canvas file's saved comments before the editor starts with them. */
function CanvasLoader(props: CanvasProps) {
  const [comments, setComments] = useState<CanvasComment[]>();
  const key = props.canvas.file.key;
  useEffect(() => {
    void getComments(key).then((list) =>
      setComments(
        (list as CanvasComment[])
          .filter((comment) => comment && typeof comment.artboardId === 'string')
          .map((comment) => ({ ...comment, artboardId: hubId(key, comment.artboardId) }))
      )
    );
  }, [key]);
  if (!comments) return <div className="studio-blank" />;
  return <CanvasView {...props} initialComments={comments} />;
}

function download(name: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CanvasView({
  canvas,
  hubPort,
  initialComments,
  status,
  onStatus: setStatus,
  onSwitchFile
}: CanvasProps & { initialComments: CanvasComment[] }) {
  // Artboards, comments and hub ids belong to the file shown; activity and files to the project.
  const key = canvas.file.key;
  const fileSlug = canvas.file.slug;
  const copy = useMemo(() => createCanvasCopy('en', { assistantName: ASSISTANT.name }), []);
  const files = useCanvasFiles(canvas);
  const comments = useLocalComments({ authorName: 'You', initial: initialComments });
  const [panel, setPanel] = useState<'settings' | 'comments' | null>(null);
  const [propertiesRequest, setPropertiesRequest] = useState(0);
  const [preview, setPreview] = useState<string>();
  const [library, setLibrary] = useState(false);
  const closeLibrary = useCallback(() => setLibrary(false), []);
  const [deleting, setDeleting] = useState<string>();
  const [keeping, setKeeping] = useState<KeepRequest>();
  const cancelKeep = useCallback(() => setKeeping(undefined), []);
  /** The agent is writing artboards: their placeholders take the empty canvas's place. */
  const [drafting, setDrafting] = useState(false);
  const [project, setProject] = useState<ProjectLibrary>(NO_PROJECT);
  /** An artboard id as the agent's tools take it: qualified by its file. */
  const agentId = useCallback(
    (artboardId: string) => `${fileSlug}:${localId(key, artboardId)}`,
    [fileSlug, key]
  );

  const send = useCallback(
    async (message: Parameters<typeof post>[0], done: string) => {
      try {
        setStatus((await post(message)) ? done : 'Could not send');
      } catch (cause) {
        setStatus(`Could not send: ${String(cause)}`);
      }
    },
    [setStatus]
  );

  // The project's components for the Insert panel, read each time it opens.
  useEffect(() => {
    if (!library) return;
    let stopped = false;
    getComponents(canvas.key)
      .then((answer) => {
        if (stopped) return;
        setProject({
          items: projectItems(answer.components, answer.limit),
          file: answer.file?.name ?? null,
          loaded: true,
          limit: answer.limit
        });
      })
      .catch(() => {
        if (!stopped) setProject((current) => ({ ...current, loaded: true }));
      });
    return () => {
      stopped = true;
    };
  }, [library, canvas.key]);
  const insertables = useMemo(
    () => [...LIBRARY_INSERTABLES, ...projectInsertables(project.items)],
    [project.items]
  );

  const nameOf = useCallback(
    (artboardId: string) =>
      files.artboards.find((artboard) => artboard.id === artboardId)?.name ?? artboardId,
    [files.artboards]
  );

  const askAssistant = useCallback(
    (comment: CanvasComment, message: string) => {
      void send(
        {
          type: 'comment',
          canvas: canvas.name,
          file: canvas.file.name,
          artboard: agentId(comment.artboardId),
          name: nameOf(comment.artboardId),
          commentId: comment.id,
          nodeId: comment.path,
          tag: comment.target.tag,
          text: comment.target.text,
          message
        },
        'Sent the comment to the chat'
      );
    },
    [canvas.name, canvas.file.name, agentId, nameOf, send]
  );

  const editor = useCanvasEditor({
    artboards: files.artboards,
    copy,
    onChange: files.onChange,
    comments,
    onAskAssistant: askAssistant,
    currentUserName: 'You',
    bridge: BRIDGE,
    insertables
  });
  const agent = useAgentSession({
    editor,
    comments,
    enabled: Boolean(hubPort),
    ...(hubPort ? { url: `ws://127.0.0.1:${hubPort}` } : {})
  });

  // The Insert panel's keys: I opens it; while it is open, "/" or a typed character goes to its
  // search, and Escape closes it (from an artboard too).
  const libraryKeys = useRef<LibraryKeys | null>(null);
  const canInsert = editor.editable && files.artboards.length > 0;
  useStudioKeys(editor, (input) => {
    if (input.phase !== 'down') return false;
    if (library) {
      if (input.key === 'Escape') {
        closeLibrary();
        return true;
      }
      if (!printable(input) || !libraryKeys.current) return false;
      libraryKeys.current.type(input.key === '/' ? '' : input.key);
      return true;
    }
    if (canInsert && printable(input) && !input.shift && input.key.toLowerCase() === LIBRARY_KEY) {
      setLibrary(true);
      return true;
    }
    return false;
  });

  const main = useRef<HTMLElement>(null);
  useDotGrid(main);
  const view = useViewMode({ editor, artboards: files.artboards, main });

  // Keys the window keeps for itself arrive as messages (host-messages.ts).
  const { handleKey } = editor;
  const { mode, refocus } = view;
  useEffect(
    () =>
      onHostMessage((message) => {
        if (message.type !== 'zoom') return;
        if (message.action === 'fit' && mode === 'page') refocus();
        else handleKey(zoomKey(message.action));
      }),
    [handleKey, mode, refocus]
  );
  // The page zoom steps the shell undid (page-zoom.ts) zoom the canvas instead.
  useEffect(
    () =>
      onPageZoomStep((step) => {
        if (!claimZoom('page')) return;
        if (step.kind === 'reset') handleKey(zoomKey('reset'));
        else zoomCanvasBy(step.ratio);
      }),
    [handleKey]
  );

  const sendSelection = useCallback(() => {
    const selection = editor.selection;
    if (!selection) {
      const active = editor.activeArtboardId;
      if (!active) return setStatus('Select an artboard or an element first');
      return void send(
        {
          type: 'artboard',
          canvas: canvas.name,
          file: canvas.file.name,
          artboard: agentId(active),
          name: nameOf(active)
        },
        `Sent ${nameOf(active)} to the chat`
      );
    }
    const element = elementAt(editor.htmlOf(selection.artboardId), selection.node.path);
    void send(
      {
        type: 'element',
        canvas: canvas.name,
        file: canvas.file.name,
        artboard: agentId(selection.artboardId),
        name: nameOf(selection.artboardId),
        nodeId: selection.node.path,
        tag: selection.node.tag,
        selector: element?.selector ?? selection.node.tag,
        html: element?.html ?? ''
      },
      `Sent <${selection.node.tag}> to the chat`
    );
  }, [editor, canvas.name, canvas.file.name, agentId, nameOf, send, setStatus]);

  // Changes inside the artboards (hover, selection, edits) reach this page through the editor.
  const { hover, selection, revision, tool } = editor;

  // The window offers the selected element as an `@` mention, in its pill above the chat and in
  // "Add canvas context" (gui/mentions.js); a moment after it settles, and none once it goes.
  const projectKey = canvas.key;
  const selected = selection ? `${selection.artboardId}\n${selection.node.path}\n${selection.node.tag}` : '';
  const reportSelection = useRef<() => void>(() => {});
  reportSelection.current = () => {
    const current = editor.selection;
    if (!current) {
      void post({ ...NO_SELECTION, project: projectKey }).catch(() => {});
      return;
    }
    const element = elementAt(editor.htmlOf(current.artboardId), current.node.path);
    void post({
      type: 'selection',
      project: projectKey,
      canvas: canvas.name,
      file: canvas.file.name,
      artboard: agentId(current.artboardId),
      name: nameOf(current.artboardId),
      nodeId: current.node.path,
      tag: current.node.tag,
      selector: element?.selector ?? current.node.tag,
      html: (element?.html ?? '').slice(0, SELECTION_HTML_LIMIT)
    }).catch(() => {});
  };
  useEffect(() => {
    void selected;
    const timer = setTimeout(() => reportSelection.current(), SELECTION_DELAY_MS);
    return () => clearTimeout(timer);
  }, [selected]);
  useEffect(() => () => void post({ ...NO_SELECTION, project: projectKey }).catch(() => {}), [projectKey]);

  // The window's index of the project (mentions, pill) follows files and artboards made, renamed
  // or deleted here.
  const filesSignature = JSON.stringify([
    canvas.files.map((entry) => [entry.slug, entry.name, entry.count]),
    canvas.artboards.map((artboard) => [artboard.id, artboard.name])
  ]);
  const firstSignature = useRef(true);
  useEffect(() => {
    void filesSignature;
    if (firstSignature.current) {
      firstSignature.current = false;
      return;
    }
    void post({ type: 'files', project: projectKey }).catch(() => {});
  }, [filesSignature, projectKey]);
  useEffect(() => {
    void [hover, selection, revision, tool, panel, preview, library];
    activity();
  }, [hover, selection, revision, tool, panel, preview, library]);

  // Comments are saved with the canvas, without the page's id prefix.
  const commentList = comments.comments;
  const firstComments = useRef(true);
  useEffect(() => {
    if (firstComments.current) {
      firstComments.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void saveComments(
        key,
        commentList.map((comment) => ({ ...comment, artboardId: localId(key, comment.artboardId) }))
      );
    }, COMMENTS_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [commentList, key]);

  const active = editor.activeArtboardId;
  const activeArtboard = files.artboards.find((artboard) => artboard.id === active);
  const previewArtboard = files.artboards.find((artboard) => artboard.id === preview);

  const remove = async (artboardId: string) => {
    if (deleting !== artboardId) {
      setDeleting(artboardId);
      setTimeout(() => setDeleting((current) => (current === artboardId ? undefined : current)), 3000);
      return;
    }
    setDeleting(undefined);
    try {
      await files.remove(artboardId);
      setStatus(`Deleted ${nameOf(artboardId)}`);
    } catch (cause) {
      setStatus(`Could not delete: ${String(cause)}`);
    }
  };

  const attempt = (action: () => Promise<void>, failed: string) =>
    void action().catch((cause) => setStatus(`${failed}: ${String(cause)}`));

  const fileName = (slug: string) => canvas.files.find((file) => file.slug === slug)?.name ?? slug;
  const fileSwitcher: ArtboardSwitcherProps = {
    items: canvas.files.map((file) => ({ id: file.slug, label: file.name, name: file.name })),
    currentId: fileSlug,
    onChoose: (slug) => {
      if (slug !== fileSlug) onSwitchFile(slug);
    },
    onCreate: () =>
      attempt(async () => {
        const made = await createFile(canvas.key, {});
        onSwitchFile(made.slug);
        setStatus(`Made the file ${made.name}`);
      }, 'Could not make a file'),
    onDuplicate: (slug) =>
      attempt(async () => {
        const made = await createFile(canvas.key, { from: slug });
        onSwitchFile(made.slug);
        setStatus(`Duplicated ${fileName(slug)}`);
      }, 'Could not duplicate'),
    onRename: (slug, name) =>
      attempt(async () => {
        await renameFile(canvas.key, slug, name);
        setStatus(`Renamed to ${name}`);
      }, 'Could not rename'),
    onDelete: (slug) =>
      attempt(async () => {
        await deleteFile(canvas.key, slug);
        const next = canvas.files.find((file) => file.slug !== slug);
        if (slug === fileSlug && next) onSwitchFile(next.slug);
        setStatus(`Deleted ${fileName(slug)}`);
      }, 'Could not delete')
  };

  // The agent in another file of the project: the Studio goes there when it creates artboards or
  // needs the Studio on that file (capture, comment reply), else says so with a way to go.
  const noticed = useRef(new Map<string, number>());
  const onOtherFile = useCallback(
    (slug: string, { event, draft }: { event?: AgentEvent; draft?: Draft }) => {
      const name = canvas.files.find((file) => file.slug === slug)?.name ?? slug;
      const follow = draft
        ? draft.state === 'creating' || draft.state === 'created'
        : event
          ? (event.action === 'create' && event.phase === 'end') || FOLLOWED.has(event.action)
          : false;
      if (follow) {
        setStatus(`Opened ${name}: the agent is working there`);
        onSwitchFile(slug);
        return;
      }
      const last = noticed.current.get(slug) ?? 0;
      if (Date.now() - last < NOTICE_MS) return;
      noticed.current.set(slug, Date.now());
      setStatus({
        text: `The agent is working in ${name}`,
        action: { label: `Open ${name}`, run: () => onSwitchFile(slug) }
      });
    },
    [canvas.files, onSwitchFile, setStatus]
  );

  // "Keep this" on a proposal (keep-proposal.tsx).
  const proposalsOf = (artboardId: string) => siblingsOf(canvas.artboards, localId(key, artboardId));
  const askKeep = (artboardId: string) => {
    const local = localId(key, artboardId);
    const meta = canvas.artboards.find((artboard) => artboard.id === local);
    const others = proposalsOf(artboardId);
    if (!meta?.group || !others.length) return;
    setKeeping({
      id: artboardId,
      name: meta.name,
      group: meta.group,
      others: others.map((other) => other.name)
    });
  };
  const keep = (request: KeepRequest) =>
    attempt(async () => {
      setKeeping(undefined);
      const result = await keepProposal(key, localId(key, request.id));
      const told = await post({
        type: 'choice',
        canvas: canvas.name,
        file: canvas.file.name,
        artboard: `${fileSlug}:${result.kept.id}`,
        name: result.kept.name,
        group: result.kept.group,
        removed: result.removed.map((artboard) => artboard.name)
      }).catch(() => false);
      const count = result.removed.length;
      setStatus({
        text: `Kept ${result.kept.name}; deleted ${count} other${count === 1 ? '' : 's'}${told ? '' : ' (the chat did not get it)'}`,
        action: {
          label: 'Undo',
          run: () =>
            attempt(async () => {
              const { restored } = await restoreProposals(key, result.trash);
              setStatus(`Restored ${restored.length} proposal${restored.length === 1 ? '' : 's'}`);
            }, 'Could not undo')
        }
      });
    }, 'Could not keep it');
  const switcher: ArtboardSwitcherProps = {
    items: files.artboards.map((artboard) => ({
      id: artboard.id,
      label: artboard.name,
      name: canvas.artboards.find((meta) => hubId(key, meta.id) === artboard.id)?.name ?? artboard.name
    })),
    currentId: view.mode === 'page' ? view.page : (activeArtboard ?? files.artboards[0])?.id,
    onChoose: view.choose,
    onCreate: () =>
      attempt(async () => {
        view.follow(await files.create());
        setStatus('Made a new artboard');
      }, 'Could not make an artboard'),
    onDuplicate: (artboardId) =>
      attempt(async () => {
        view.follow(await files.create({ from: artboardId }));
        setStatus(`Duplicated ${nameOf(artboardId)}`);
      }, 'Could not duplicate'),
    onRename: (artboardId, name) =>
      attempt(async () => {
        await files.rename(artboardId, name);
        setStatus(`Renamed to ${name}`);
      }, 'Could not rename'),
    onDelete: (artboardId) =>
      attempt(async () => {
        await files.remove(artboardId);
        setStatus(`Deleted ${nameOf(artboardId)}`);
      }, 'Could not delete')
  };

  // The Design menu and the design-check badge (design-menu.tsx), as notes in the chat.
  const impeccable = Boolean(canvas.design?.impeccable);
  const findingsOf = (artboardId: string) => canvas.design?.checks[localId(key, artboardId)];
  const askDesign = (artboardId: string, command: DesignCommand | 'fix') => {
    const findings = command === 'fix' ? (findingsOf(artboardId)?.lines ?? []) : undefined;
    void send(
      {
        type: 'design',
        command,
        impeccable,
        canvas: canvas.name,
        file: canvas.file.name,
        artboard: agentId(artboardId),
        name: nameOf(artboardId),
        ...(findings ? { findings } : {})
      },
      command === 'fix'
        ? `Asked the agent to fix the findings on ${nameOf(artboardId)}`
        : `Sent ${command} of ${nameOf(artboardId)} to the chat`
    );
  };

  const artboardActions = (artboardId: string) => (
    <>
      {findingsOf(artboardId)?.count ? (
        <FindingsBadge
          findings={findingsOf(artboardId) as { count: number; lines: string[] }}
          onFix={() => askDesign(artboardId, 'fix')}
        />
      ) : null}
      {proposalsOf(artboardId).length ? (
        <button
          className="studio-action"
          data-keep
          onClick={() => askKeep(artboardId)}
          title="Keep this proposal and delete the others of its group"
          type="button"
        >
          Keep this
        </button>
      ) : null}
      <button
        className="studio-action"
        onClick={() =>
          void send(
            {
              type: 'artboard',
              canvas: canvas.name,
              file: canvas.file.name,
              artboard: agentId(artboardId),
              name: nameOf(artboardId)
            },
            `Sent ${nameOf(artboardId)} to the chat`
          )
        }
        title="Add this artboard to your message"
        type="button"
      >
        Chat
      </button>
      <DesignMenu impeccable={impeccable} onCommand={(command) => askDesign(artboardId, command)} />
      <button
        className="studio-action"
        data-danger={deleting === artboardId || undefined}
        onClick={() => void remove(artboardId)}
        title="Delete this artboard and its file"
        type="button"
      >
        {deleting === artboardId ? 'Delete?' : 'Delete'}
      </button>
    </>
  );

  // Empty until the first state arrives with none: not while the files of a full canvas load.
  const empty = !files.artboards.length && !canvas.artboards.length;

  return (
    <CanvasHostProvider assistant={ASSISTANT}>
      <div className="studio">
        <main className="studio-main" data-view={view.mode} ref={main}>
          {empty && !drafting ? <p className="studio-hint">{EMPTY_HINT}</p> : null}
          <ArtboardCanvas
            canvasId={key}
            commentsPanelOpen={panel === 'comments'}
            editor={editor}
            onOpenProperties={() => {
              setPanel('settings');
              setPropertiesRequest((count) => count + 1);
            }}
            onOpenSettings={(artboardId) => {
              editor.selectArtboard(artboardId);
              setPanel((current) => (current === 'settings' ? null : 'settings'));
            }}
            onPlay={setPreview}
            onToggleCommentsPanel={() => setPanel((current) => (current === 'comments' ? null : 'comments'))}
            renderArtboardActions={artboardActions}
            settingsOpen={panel === 'settings'}
            toolbarExtras={
              editor.editable ? (
                <LibraryButton
                  disabled={!files.artboards.length}
                  onToggle={() => setLibrary((open) => !open)}
                  open={library}
                />
              ) : null
            }
          />
          <LibraryToolbarStyle project={project.items} />
          <ToolbarHistoryStyle redo={copy.redo} undo={copy.undo} />
          {library ? (
            <LibraryPanel
              editor={editor}
              keys={libraryKeys}
              onClose={closeLibrary}
              onStatus={setStatus}
              project={project}
            />
          ) : null}
          <AgentPresence
            canvasKey={canvas.key}
            editor={editor}
            file={fileSlug}
            fileKey={key}
            onDrafting={setDrafting}
            onOtherFile={onOtherFile}
            onStatus={setStatus}
          />
          {view.mode === 'page' && view.page ? (
            <>
              <PageModeStyle id={view.page} />
              <PageHeader
                actions={artboardActions(view.page)}
                count={files.artboards.length}
                files={fileSwitcher}
                onBack={() => view.setMode('canvas')}
                onStep={view.step}
                onToggleSettings={() => {
                  if (view.page) editor.selectArtboard(view.page);
                  setPanel((current) => (current === 'settings' ? null : 'settings'));
                }}
                onViewport={editor.setViewport}
                settingsOpen={panel === 'settings'}
                switcher={switcher}
                viewport={editor.viewport}
              />
            </>
          ) : files.artboards.length ? (
            <CanvasPill {...switcher} files={fileSwitcher} mode={view.mode} onModeChange={view.setMode} />
          ) : empty ? (
            <EmptyPill
              files={fileSwitcher}
              folder={canvas.directory}
              onCreate={switcher.onCreate}
              status={agent.status}
            />
          ) : null}
          {files.artboards.length ? (
            <ActionsPill
              canExport={Boolean(activeArtboard)}
              folder={canvas.directory}
              history={
                editor.editable
                  ? {
                      canUndo: Boolean(active && editor.documents.read(active)?.undo.length),
                      canRedo: Boolean(active && editor.documents.read(active)?.redo.length),
                      onStep: (direction) => {
                        if (active) editor.stepFromBar(active, direction);
                      }
                    }
                  : null
              }
              main={main}
              sidePanel={panel}
              onExport={() => {
                if (activeArtboard)
                  void editor.settle(activeArtboard.id).then((html) => download(activeArtboard.name, html));
              }}
              status={agent.status}
            />
          ) : null}
          <SelectionChat main={main} onSend={sendSelection} />
          <ColorPicker editor={editor} />
          <StatusLine at={status?.at} sticky={files.error} text={status?.value} />
          {keeping ? (
            <KeepDialog onCancel={cancelKeep} onConfirm={() => keep(keeping)} request={keeping} />
          ) : null}
          {panel === 'settings' ? (
            <SidePanel label={copy.panel}>
              <Inspector
                editor={editor}
                layers={
                  <LayersPanel
                    artboardName={activeArtboard?.name}
                    copy={copy}
                    editable={editor.editable}
                    onHighlight={(nodeId) => {
                      if (active) void editor.run(active, { type: 'highlight', nodeId });
                    }}
                    onMove={(nodeId, targetId, position) => {
                      if (active) void editor.edit(active, { type: 'move', nodeId, targetId, position });
                    }}
                    onSelect={(nodeId) => {
                      if (active) void editor.selectNode(active, nodeId);
                    }}
                    onToggleHidden={(nodeId, hidden) => {
                      if (active) void editor.edit(active, { type: 'setHidden', nodeId, hidden });
                    }}
                    selectedId={
                      editor.selection?.artboardId === active ? editor.selection?.node.nodeId : undefined
                    }
                    selectedPath={
                      editor.selection?.node.ancestors.map((ancestor) => ancestor.nodeId).filter(Boolean) ??
                      []
                    }
                    tree={active ? editor.trees[active] : undefined}
                  />
                }
                onClose={() => setPanel(null)}
                propertiesRequest={propertiesRequest}
              />
            </SidePanel>
          ) : null}
          {panel === 'comments' ? (
            <CommentsPanel
              comments={comments.comments}
              copy={copy.comments}
              onClose={() => setPanel(null)}
              onDelete={editor.removeComment}
              onOpen={editor.openCommentThread}
              onResolve={editor.resolveComment}
            />
          ) : null}
          {previewArtboard ? (
            <PrototypeView
              copy={copy}
              html={editor.htmlOf(previewArtboard.id)}
              initialViewport={editor.viewport}
              name={previewArtboard.name}
              onClose={() => setPreview(undefined)}
              {...(previewArtboard.width ? { width: previewArtboard.width } : {})}
            />
          ) : null}
        </main>
      </div>
    </CanvasHostProvider>
  );
}
