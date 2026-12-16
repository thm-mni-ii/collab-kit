/** <ck-management>: the element; it draws what the store holds, puts the parts together and hands every action to the store. */

import { LitElement, html, nothing, type TemplateResult } from 'lit';

import type {
  CollabKitApi,
  ManagementElement,
  ManagementOpen,
  ManagementOptions,
  Room,
  Workpiece,
} from '../api.ts';
import { apps, info, plus, tabIcons } from './look/icons.ts';
import { textsFor, type Texts } from './look/texts.ts';
import { base, frame, tokens } from './look/theme.ts';
import type { PartEvents } from './parts/events.ts';
import { columnsFor, rowsFor } from './rows.ts';
import { Store, type FormKind, type Step, type Tab } from './store.ts';

/** What a tool sets, as properties and the lang attribute; the rest lives in the store. */
export class Management extends LitElement implements ManagementElement {
  static override properties = {
    ck: { attribute: false },
    newWorkpiece: { attribute: false },
    findPeople: { attribute: false },
    tabs: { attribute: false },
    extraTabs: { attribute: false },
    archive: { attribute: false },
    archiveDelete: { attribute: false },
    intro: { attribute: false },
    info: { attribute: false },
    language: { attribute: 'lang' },
    infoOpen: { state: true },
  };

  static override styles = [tokens, base, frame];

  declare ck: CollabKitApi | undefined;
  declare newWorkpiece: ManagementOptions['newWorkpiece'];
  declare findPeople: ManagementOptions['findPeople'];
  declare tabs: ManagementOptions['tabs'];
  declare extraTabs: ManagementOptions['extraTabs'];
  declare archive: ManagementOptions['archive'];
  declare archiveDelete: ManagementOptions['archiveDelete'];
  declare intro: ManagementOptions['intro'];
  declare info: ManagementOptions['info'];
  /** The lang attribute; left out, the one of the page counts. */
  declare language: string | undefined;
  /** Whether the longer explanation under the title is shown. */
  declare infoOpen: boolean;

  /** Data and calls to CK; it has the element drawn again on every change. */
  private readonly store = new Store(this, () => this.t);

  constructor() {
    super();
    this.infoOpen = false;
    // What the parts ask for goes to the store, and no further than here.
    this.listen('ck-form-open', ({ kind }) => this.store.openForm(kind));
    this.listen('ck-form-close', () => this.store.closeForm());
    this.listen('ck-form-input', () => this.store.clearError());
    this.listen(
      'ck-form-submit',
      ({ kind, text, choice }) => void this.store.submit(kind, text, choice),
    );
    this.listen('ck-archive', () => void this.store.archive());
    this.listen('ck-restore', () => void this.store.restore());
    this.listen('ck-delete', () => void this.store.deleteForGood());
    this.listen('ck-grant-toggle', ({ grant, chip }) => void this.store.toggle(grant, chip));
    this.listen('ck-grant-give', ({ groupId }) => {
      const room = this.store.room();
      if (room !== undefined) {
        void this.store.give(room, groupId);
      }
    });
    this.listen('ck-grant-give-everywhere', () => {
      const group = this.store.group();
      if (group !== undefined) {
        void this.store.giveEverywhere(group);
      }
    });
    this.listen('ck-grant-remove', ({ grant }) => void this.store.removeGrant(grant));
    this.listen('ck-workpiece-open', ({ workpiece }) => {
      const room = this.store.room();
      if (room !== undefined) {
        this.open(workpiece, room);
      }
    });
    this.listen('ck-workpiece-take-out', ({ roomId, workpieceId }) => {
      const room = this.store.state.rooms.find((each) => each._id === roomId);
      if (room !== undefined) {
        void this.store.takeOut(room, workpieceId);
      }
    });
    this.listen('ck-workpiece-put-in', ({ roomId, workpieceId }) => {
      void this.store.putIn(roomId, workpieceId);
    });
    this.listen('ck-member-pick', ({ person }) => {
      const group = this.store.group();
      if (group !== undefined) {
        void this.store.pick(group, person);
      }
    });
    this.listen('ck-goto', (ref) => void this.store.goto(ref));
    this.listen('ck-table-search', ({ query }) => this.store.search(query));
    this.listen('ck-table-sort', ({ key }) => this.store.sortBy(key));
    this.listen('ck-table-filter', ({ key, id }) => this.store.filterBy(key, id));
    this.listen('ck-table-reset', () => this.store.resetView());
    this.listen('ck-table-open', ({ id }) => void this.store.select(id));
    this.listen('ck-member-dismiss', ({ actorId }) => {
      const group = this.store.group();
      if (group !== undefined) {
        void this.store.dismiss(group, actorId);
      }
    });
  }

  /** Asks for rooms, groups and workpieces anew; the selection stays where it still exists. */
  reload(): Promise<void> {
    return this.store.load();
  }

  /** The words in the language of the element, else of the page. */
  private get t(): Texts {
    return textsFor(this.language ?? document.documentElement.lang);
  }

  /** Takes an event of a part and hands what it carries on. */
  private listen<Name extends keyof PartEvents>(
    name: Name,
    handle: (detail: PartEvents[Name]) => void,
  ): void {
    this.addEventListener(name, (event) => {
      event.stopPropagation();
      handle(event.detail as PartEvents[Name]);
    });
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    // Another ck may be another person, so everything is asked for anew.
    if (changed.has('ck')) {
      void this.store.load();
    }
    // A tab the tool took away is no longer shown.
    const { extra } = this.store.state;
    if (extra !== undefined && !(this.extraTabs ?? []).some((each) => each.id === extra)) {
      this.store.showExtra(undefined);
    }
    // An own tab the tool took away is no longer shown either.
    if (changed.has('tabs') || changed.has('extraTabs')) {
      void this.store.fit();
    }
  }

  protected override updated(): void {
    // Tells screen readers, and whoever waits, that calls to CK are under way.
    this.toggleAttribute('aria-busy', this.store.state.busy);
  }

  protected override render(): TemplateResult | typeof nothing {
    if (this.ck === undefined) {
      return nothing;
    }
    const { t } = this;
    const { tab, extra, failure, saved } = this.store.state;
    const shown = this.store.shownTabs();
    const intro = this.intro ?? t.intro;
    const explains = this.info !== false;
    const labels: Record<Tab, string> = {
      rooms: t.rooms,
      groups: t.groups,
      workpieces: t.workpieces,
      archive: t.archiveTab,
    };

    return html`<div class="frame">
      <div class="title">
        <h1>${t.title}</h1>
        ${
          explains
            ? html`<button
                class="info"
                aria-label=${t.infoToggle}
                aria-expanded=${this.infoOpen}
                @click=${() => (this.infoOpen = !this.infoOpen)}
              >
                ${info}
              </button>`
            : nothing
        }
      </div>
      ${intro === '' ? nothing : html`<p class="subtitle">${intro}</p>`}
      ${explains && this.infoOpen ? this.infoView(t) : nothing}
      <div class="layout">
        <nav class="bar" role="tablist" aria-orientation="vertical">
          ${shown.map((each) => this.tabButton(each, labels[each]))}
          ${(this.extraTabs ?? []).map((each) => this.extraButton(each.id, each.label))}
        </nav>
        <div class="main">
          ${failure === undefined ? nothing : html`<p class="error banner" role="alert">${failure}</p>`}
          ${saved === undefined ? nothing : html`<p class="hint banner" role="status">${saved}</p>`}
          ${
            extra === undefined && !shown.includes(tab)
              ? // Neither an own tab nor one of the tool is left to show.
                nothing
              : extra === undefined
                ? html`<div class="body">
                    ${this.opened() ? this.detailView(t, labels[tab]) : this.tableView(t)}
                  </div>`
                : // What the tab shows the tool puts into its light DOM.
                  html`<div class="extra"><slot name=${extra}></slot></div>`
          }
        </div>
      </div>
    </div>`;
  }

  /** The longer explanation: the words of the panel and the rules that are not to be seen in it. */
  private infoView(t: Texts): TemplateResult {
    const entries = [
      [t.glossRoom, t.glossRoomText],
      [t.glossWorkpiece, t.glossWorkpieceText],
      [t.glossGroup, t.glossGroupText],
      [t.glossAccess, t.glossAccessText],
      [t.glossEverywhere, t.glossEverywhereText],
      [t.glossPerson, t.glossPersonText],
      [t.glossCreate, t.glossCreateText],
      [t.glossArchive, t.glossArchiveText],
    ];

    return html`<div class="more">
      ${entries.map(([term, text]) => html`<p><b>${term}</b> ${text}</p>`)}
    </div>`;
  }

  private tabButton(tab: Tab, label: string): TemplateResult {
    return html`<button
      class="tab"
      role="tab"
      aria-selected=${this.store.state.extra === undefined && this.store.state.tab === tab}
      @click=${() => void this.store.show(tab)}
    >
      ${tabIcons[tab]} ${label}
    </button>`;
  }

  /** The button of a tab of the tool, with the label the tool gave it. */
  private extraButton(id: string, label: string): TemplateResult {
    return html`<button
      class="tab"
      role="tab"
      aria-selected=${this.store.state.extra === id}
      @click=${() => this.store.showExtra(id)}
    >
      ${apps} ${label}
    </button>`;
  }

  /** The button at the top of a list that opens the form to create one, and the form once open. */
  private createBlock(
    t: Texts,
    kind: FormKind,
    label: string,
    placeholder: string,
    choices?: readonly { readonly value: string; readonly label: string }[],
  ): TemplateResult {
    const { form, busy } = this.store.state;

    return html`<div class="create">
      <button class="link" @click=${() => this.store.openForm(kind)}>${plus} ${label}</button>
      ${
        form?.kind === kind
          ? html`<ck-form
              block
              .t=${t}
              .kind=${kind}
              .placeholder=${placeholder}
              .label=${t.create}
              .busy=${busy}
              .error=${form.error}
              .choices=${choices}
              .choiceLabel=${t.inRoom}
            ></ck-form>`
          : nothing
      }
    </div>`;
  }

  /** Whether a room, group, workpiece or entry of the shown tab is open instead of the table. */
  private opened(): boolean {
    const { store } = this;
    const { tab } = store.state;
    return (
      (tab === 'rooms' && store.room() !== undefined) ||
      (tab === 'groups' && store.group() !== undefined) ||
      (tab === 'workpieces' && store.workpiece() !== undefined) ||
      (tab === 'archive' && store.archiveEntry() !== undefined)
    );
  }

  /** The open one with the way back to the table. */
  private detailView(t: Texts, label: string): TemplateResult {
    const { tab, trail } = this.store.state;
    // Back leads to the step before, or to the table where the trail begins.
    const before = trail.at(-2);
    const back = t.back.replace('{tab}', before === undefined ? label : this.store.titleOf(before));

    return html`<div class="detail">
      <button class="link back" aria-label=${back} @click=${() => void this.store.back()}>
        ← ${back}
      </button>
      ${trail.length > 1 ? this.trailView(t, trail) : nothing}
      ${
        tab === 'rooms'
          ? this.roomDetail(t)
          : tab === 'groups'
            ? this.groupDetail(t)
            : tab === 'archive'
              ? this.archiveDetail(t)
              : this.workpieceDetail(t)
      }
    </div>`;
  }

  /** The way taken: earlier steps jump back, the last one is where the person is. */
  private trailView(t: Texts, trail: readonly Step[]): TemplateResult {
    return html`<nav class="trail" aria-label=${t.trail}>
      ${trail.map((step, index) =>
        index === trail.length - 1
          ? html`<b>${this.store.titleOf(step)}</b>`
          : html`<button class="goto" @click=${() => void this.store.jump(index)}>
                ${this.store.titleOf(step)}
              </button>
              <span aria-hidden="true">›</span>`,
      )}
    </nav>`;
  }

  /** The table of the shown tab, with the button to create one above it where the person may. */
  private tableView(t: Texts): TemplateResult {
    const { store } = this;
    const { tab, loaded, mayCreate, rooms, groups, workpieces, archived, view } = store.state;
    const data = { rooms, groups, workpieces, archived };
    const all = rowsFor(tab, t, data);
    // A workpiece is made by the tool and lies in a room, so both must be there.
    const creates = this.newWorkpiece !== undefined && rooms.length > 0;
    const none = {
      rooms: t.noRooms,
      groups: t.noGroups,
      workpieces: t.noWorkpiecesAtAll,
      archive: t.noArchived,
    }[tab];

    return html`<div class="list">
      ${
        tab === 'rooms' && mayCreate
          ? this.createBlock(t, 'room', t.newRoom, t.roomName)
          : tab === 'groups' && mayCreate
            ? this.createBlock(t, 'group', t.newGroup, t.groupName)
            : tab === 'workpieces' && creates
              ? this.createBlock(
                  t,
                  'workpiece',
                  t.newWorkpiece,
                  t.workpieceName,
                  rooms.map((room) => ({ value: room._id, label: room.name })),
                )
              : nothing
      }
      ${
        !loaded || all.length === 0
          ? html`<div class="items"><p class="empty">${loaded ? none : t.loading}</p></div>`
          : html`<ck-table
              .t=${t}
              .columns=${columnsFor(tab, t)}
              .all=${all}
              .view=${view[tab]}
            ></ck-table>`
      }
    </div>`;
  }

  private workpieceDetail(t: Texts): TemplateResult | typeof nothing {
    const { store } = this;
    const workpiece = store.workpiece();
    if (workpiece === undefined) {
      return nothing;
    }
    const { forkOf } = workpiece;

    return html`<ck-workpiece-detail
      .t=${t}
      .workpiece=${workpiece}
      .source=${forkOf === undefined ? undefined : store.state.workpieces.get(forkOf.id)}
      .rooms=${store.state.rooms}
      .groups=${store.state.groups}
      .use=${store.state.use}
      .names=${store.state.names}
      .busy=${store.state.busy}
      .form=${store.state.form}
      .archives=${this.archive === true}
    ></ck-workpiece-detail>`;
  }

  private archiveDetail(t: Texts): TemplateResult | typeof nothing {
    const { store } = this;
    const entry = store.archiveEntry();
    if (entry === undefined) {
      return nothing;
    }

    return html`<ck-archive-detail
      .t=${t}
      .entry=${entry}
      .rooms=${store.state.rooms}
      .form=${store.state.form}
      .busy=${store.state.busy}
      .canDelete=${this.archiveDelete === true && (store.state.archiveCapabilities?.deleteAllowed ?? true)}
    ></ck-archive-detail>`;
  }

  private roomDetail(t: Texts): TemplateResult | typeof nothing {
    const { store } = this;
    const room = store.room();
    if (room === undefined) {
      return nothing;
    }
    const detail = store.detailOf(room._id);

    return html`<ck-room-detail
      .t=${t}
      .room=${room}
      .workpieces=${store.state.workpieces}
      .groups=${store.state.groups}
      .manages=${detail?.rights.includes('manage') === true}
      .edits=${detail?.rights.includes('edit') === true}
      .grants=${detail?.grants}
      .creates=${this.newWorkpiece !== undefined}
      .busy=${store.state.busy}
      .form=${store.state.form}
      .archives=${this.archive === true}
    ></ck-room-detail>`;
  }

  private groupDetail(t: Texts): TemplateResult | typeof nothing {
    const { store } = this;
    const group = store.group();
    if (group === undefined) {
      return nothing;
    }
    const detail = store.detailOf(group._id);

    return html`<ck-group-detail
      .t=${t}
      .group=${group}
      .names=${store.state.names}
      .manages=${detail?.rights.includes('manage') === true}
      .grants=${detail?.grants}
      .searches=${this.findPeople !== undefined}
      .mayEverywhere=${store.state.mayCreate}
      .busy=${store.state.busy}
      .form=${store.state.form}
      .placeName=${(scope: Parameters<Store['placeName']>[0]) => store.placeName(scope)}
      .known=${(scope: Parameters<Store['knows']>[0]) => store.knows(scope)}
      .archives=${this.archive === true}
    ></ck-group-detail>`;
  }

  /** Tells the tool which workpiece to open; what opening means is up to it. */
  private open(workpiece: Workpiece, room: Room): void {
    const detail: ManagementOpen = { workpiece, room };
    this.dispatchEvent(new CustomEvent('ck-open', { detail, bubbles: true, composed: true }));
  }
}
