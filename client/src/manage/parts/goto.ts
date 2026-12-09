/** A name that points at another room, group or workpiece: a click opens it in <ck-management>. */

import { html, type TemplateResult } from 'lit';

import { emit } from './events.ts';

/** The label as a link; the host sends ck-goto, the store decides whether there is something to open. */
export function goto(host: HTMLElement, kind: string, id: string, label: string): TemplateResult {
  return html`<button class="goto" @click=${() => emit(host, 'ck-goto', { kind, id })}>
    ${label}
  </button>`;
}
