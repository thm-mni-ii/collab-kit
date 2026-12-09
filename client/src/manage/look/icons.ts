/** The few icons of <ck-management>, drawn in the color of the text around them. */

import { html, svg, type SVGTemplateResult, type TemplateResult } from 'lit';

/** One stroke icon of 16 by 16; hidden from screen readers, its button says what it does. */
function icon(path: SVGTemplateResult): TemplateResult {
  return html`<svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    ${path}
  </svg>`;
}

export const plus = icon(svg`<path d="M8 3v10M3 8h10" />`);
export const cross = icon(svg`<path d="M4 4l8 8M12 4l-8 8" />`);
export const info = icon(svg`<circle cx="8" cy="8" r="6" /><path d="M8 7.5V11M8 5.2v.1" />`);
export const person = icon(
  svg`<circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.5-2.5 2.5-4 5-4s4.5 1.5 5 4" />`,
);
export const pseudonym = icon(
  svg`<circle cx="8" cy="5.5" r="2.5" stroke-dasharray="2 2" /><path d="M3 13.5c.5-2.5 2.5-4 5-4s4.5 1.5 5 4" stroke-dasharray="2 2" />`,
);
export const forward = icon(svg`<path d="M3 8h10M9 4l4 4-4 4" />`);
export const funnel = icon(svg`<path d="M2.5 3h11L9.5 8.5V13l-3-1.5V8.5z" />`);

/** The icons of the tabs, in the sidebar. */
export const doorway = icon(svg`<path d="M3.5 14V2.5h9V14M2 14h12M10 8.5v.1" />`);
export const people = icon(
  svg`<circle cx="6" cy="5.5" r="2.2" /><path d="M2 13c.4-2.2 2-3.5 4-3.5s3.6 1.3 4 3.5M10.5 3.6a2.2 2.2 0 0 1 0 3.8M11.5 9.7c1.5.4 2.3 1.6 2.5 3.3" />`,
);
export const sheet = icon(svg`<path d="M4 2h5.5L12.5 5v9H4zM9 2v3.5h3.5M6 8.5h4M6 11h4" />`);
export const box = icon(svg`<path d="M2 3.5h12V6H2zM3 6v7.5h10V6M6.5 9h3" />`);
export const apps = icon(svg`<path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z" />`);

export const tabIcons = {
  rooms: doorway,
  groups: people,
  workpieces: sheet,
  archive: box,
} as const;
