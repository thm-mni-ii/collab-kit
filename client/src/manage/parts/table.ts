/** <ck-table>: the rows of a tab with a search field, sortable and filterable columns, and a line of hits. */

import { LitElement, css, html, nothing, type TemplateResult } from 'lit';

import { funnel } from '../look/icons.ts';
import type { Texts } from '../look/texts.ts';
import { base } from '../look/theme.ts';
import {
  narrow,
  narrowed,
  optionCount,
  ordered,
  type Column,
  type Row,
  type TableView,
} from '../rows.ts';
import { emit } from './events.ts';

/** Takes every row of a tab and what was asked of it; it narrows and orders them itself, so the counts of the filters fit. */
export class CkTable extends LitElement {
  static override properties = {
    t: { attribute: false },
    columns: { attribute: false },
    all: { attribute: false },
    view: { attribute: false },
    menu: { state: true },
  };

  static override styles = [
    base,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
      }
      .search {
        flex: none;
        width: 100%;
        margin-bottom: 8px;
      }
      .scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
      }
      th,
      td {
        padding: 8px 6px;
        text-align: left;
        border-bottom: 1px solid var(--border);
      }
      th {
        position: sticky;
        top: 0;
        z-index: 1;
        font-weight: 500;
        white-space: nowrap;
        background: var(--surface);
      }
      th .tool {
        padding: 0 3px;
        color: var(--text-muted);
      }
      th .tool.on {
        color: var(--accent);
      }
      .menu {
        position: absolute;
        top: 100%;
        left: 0;
        z-index: 2;
        display: flex;
        flex-direction: column;
        min-width: 160px;
        padding: 4px;
        font-weight: 400;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius);
      }
      .menu button {
        padding: 5px 8px;
        text-align: left;
        border-radius: calc(var(--radius) - 2px);
      }
      .menu button[aria-checked='true'] {
        background: var(--surface-alt);
        color: var(--accent);
      }
      tr.entry {
        cursor: pointer;
      }
      tr.entry:hover td {
        background: var(--surface-alt);
      }
      .foot {
        display: flex;
        flex: none;
        justify-content: space-between;
        align-items: center;
        padding-top: 8px;
        font-size: 12px;
        color: var(--text-muted);
      }
      .foot .link {
        border: none;
        padding: 0;
      }
      @container (max-width: 520px) {
        .date {
          display: none;
        }
      }
      .none {
        text-align: center;
        color: var(--text-muted);
      }
    `,
  ];

  declare t: Texts;
  declare columns: readonly Column[];
  declare all: readonly Row[];
  declare view: TableView;
  /** The key of the column whose filter menu is open. */
  declare menu: string | undefined;

  constructor() {
    super();
    this.menu = undefined;
  }

  /** Clicking anywhere else closes the menu. */
  private readonly away = (event: Event): void => {
    if (this.menu !== undefined && !event.composedPath().includes(this)) {
      this.menu = undefined;
    }
  };

  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener('click', this.away);
  }

  override disconnectedCallback(): void {
    document.removeEventListener('click', this.away);
    super.disconnectedCallback();
  }

  protected override render(): TemplateResult {
    const { t, columns, all, view } = this;
    const rows = ordered(narrow(all, view), view);
    const hits =
      rows.length === all.length
        ? t.hitsAll.replace('{n}', `${all.length}`)
        : t.hits.replace('{n}', `${rows.length}`).replace('{m}', `${all.length}`);

    return html`
      <input
        class="search"
        type="search"
        placeholder=${t.search}
        aria-label=${t.search}
        .value=${view.query}
        @input=${(event: Event) =>
          emit(this, 'ck-table-search', { query: (event.target as HTMLInputElement).value })}
      />
      <div class="scroll">
        <table>
          <thead>
            <tr>
              ${columns.map((column) => this.head(column))}
            </tr>
          </thead>
          <tbody>
            ${
              rows.length === 0
                ? html`<tr>
                    <td class="none" colspan=${columns.length}>
                      ${t.noMatches}
                      <button class="link" @click=${() => emit(this, 'ck-table-reset')}>
                        ${t.resetAll}
                      </button>
                    </td>
                  </tr>`
                : rows.map(
                    (row) =>
                      html`<tr
                        class="entry"
                        @click=${() => emit(this, 'ck-table-open', { id: row.id })}
                      >
                        ${columns.map(
                          (column) =>
                            html`<td class=${column.key === 'date' ? 'date' : ''}>
                              ${
                                column.key === 'name'
                                  ? html`<button
                                      @click=${(event: Event) => {
                                        // The row opens it once; the button only makes the row reachable by keyboard.
                                        event.stopPropagation();
                                        emit(this, 'ck-table-open', { id: row.id });
                                      }}
                                    >
                                      ${row.text['name']}
                                    </button>`
                                  : row.text[column.key]
                              }
                            </td>`,
                        )}
                      </tr>`,
                  )
            }
          </tbody>
        </table>
      </div>
      <div class="foot">
        <span role="status">${hits}</span>
        ${
          narrowed(view)
            ? html`<button class="link" @click=${() => emit(this, 'ck-table-reset')}>
                ${t.reset}
              </button>`
            : nothing
        }
      </div>
    `;
  }

  /** A column head: the label, the arrow of the sorting, and the funnel if it can be filtered. */
  private head(column: Column): TemplateResult {
    const { t, all, view } = this;
    const sorted = view.sort.key === column.key;
    const picked = view.filters[column.key];
    const label = column.label;

    return html`<th
      class=${column.key === 'date' ? 'date' : ''}
      aria-sort=${sorted ? (view.sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
    >
      ${label}
      <button
        class="tool ${sorted ? 'on' : ''}"
        aria-label=${t.sortBy.replace('{col}', label)}
        @click=${() => emit(this, 'ck-table-sort', { key: column.key })}
      >
        ${sorted ? (view.sort.dir === 1 ? '↑' : '↓') : '↕'}
      </button>
      ${
        column.filter === undefined
          ? nothing
          : html`<button
              class="tool ${picked === undefined ? '' : 'on'}"
              aria-label=${t.filterBy.replace('{col}', label)}
              aria-expanded=${this.menu === column.key}
              @click=${() => (this.menu = this.menu === column.key ? undefined : column.key)}
            >
              ${funnel}
            </button>`
      }
      ${
        this.menu === column.key && column.filter !== undefined
          ? html`<div class="menu" role="menu">
              <button
                role="menuitemradio"
                aria-checked=${picked === undefined}
                @click=${() => this.choose(column.key, undefined)}
              >
                ${t.filterAll}
              </button>
              ${column.filter.map(
                (option) =>
                  html`<button
                    role="menuitemradio"
                    aria-checked=${picked === option.id}
                    @click=${() => this.choose(column.key, option.id)}
                  >
                    ${option.label} (${optionCount(all, view, column.key, option.id)})
                  </button>`,
              )}
            </div>`
          : nothing
      }
    </th>`;
  }

  /** Picks an option, or none, and closes the menu. */
  private choose(key: string, id: string | undefined): void {
    this.menu = undefined;
    emit(this, 'ck-table-filter', id === undefined ? { key } : { key, id });
  }
}
