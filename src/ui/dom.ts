import { type Raw, html } from '../core/html';

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
export const set = (el: Element, h: Raw | string) => { el.innerHTML = String(h); };

let timer = 0;
export function toast(msg: string) {
  const t = $('#toast')!;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(timer); timer = window.setTimeout(() => t.classList.remove('show'), 4000);
}

/** Resolves with the form's values, or null when cancelled. */
export function dialog(title: string, body: Raw, ok = 'OK', danger = false): Promise<Record<string, string> | null> {
  const d = $<HTMLDialogElement>('#dlg')!;
  set(d, html`<form method="dialog"><h2 id="dlgTitle">${title}</h2><div class="dlg-body">${body}</div>
    <div class="actions"><button value="cancel" formnovalidate class="btn">${ok ? 'Cancel' : 'Close'}</button>${ok && html`<button value="ok" class="btn ${danger ? 'danger' : 'primary'}">${ok}</button>`}</div></form>`);
  d.returnValue = '';
  d.showModal();
  return new Promise(res => d.addEventListener('close', () => {
    const v = d.returnValue === 'ok' ? (Object.fromEntries(new FormData($<HTMLFormElement>('form', d)!)) as Record<string, string>) : null;
    set(d, ''); res(v);
  }, { once: true }));
}
export const confirmBox = async (title: string, text: string, ok = 'Continue', danger = false) => (await dialog(title, html`<p>${text}</p>`, ok, danger)) !== null;

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
