// A short notice at the bottom of the Studio, for what the host adapter did on its own (an export
// saved in the project). The Studio has no notice API for hosts, and its status line says only
// "Exported <name>".

/** How long a notice stays, in ms. */
export const NOTICE_MS = 8000;

let shown: { element: HTMLElement; timer: number } | undefined;

export function showNotice(text: string, tone: 'info' | 'error' = 'info'): void {
  if (shown) {
    window.clearTimeout(shown.timer);
    shown.element.remove();
  }
  const element = document.createElement('div');
  element.className = 'c4a-host-notice';
  element.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  element.textContent = text;
  element.title = 'Click to close';
  Object.assign(element.style, {
    position: 'fixed',
    left: '50%',
    bottom: '56px',
    transform: 'translateX(-50%)',
    zIndex: '2147483000',
    maxWidth: 'min(560px, calc(100vw - 32px))',
    padding: '8px 14px',
    borderRadius: '8px',
    border: `1px solid ${tone === 'error' ? '#7f1d1d' : '#3f3f46'}`,
    background: tone === 'error' ? '#450a0a' : '#18181b',
    color: '#fafafa',
    font: '13px/1.4 system-ui, sans-serif',
    boxShadow: '0 8px 24px rgb(0 0 0 / 0.35)',
    cursor: 'default',
    overflowWrap: 'anywhere'
  } satisfies Partial<CSSStyleDeclaration>);
  const close = () => {
    if (shown?.element !== element) return;
    window.clearTimeout(shown.timer);
    element.remove();
    shown = undefined;
  };
  element.addEventListener('click', close);
  document.body.appendChild(element);
  shown = { element, timer: window.setTimeout(close, NOTICE_MS) };
}
