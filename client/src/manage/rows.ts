/** What the tables of <ck-management> hold: columns and rows per tab, and how search, filters and sorting narrow them. */

import type { ArchiveEntry, Group, Named, Room, Workpiece } from '../api.ts';
import type { Texts } from './look/texts.ts';
import { kindName } from './parts/archive.ts';
import { roomCount } from './parts/workpiece.ts';
import type { Tab } from './store.ts';

/** One value a column can be filtered by. */
export interface Option {
  readonly id: string;
  readonly label: string;
}

/** One column of a table; it can be filtered only if it names options. */
export interface Column {
  readonly key: string;
  readonly label: string;
  readonly filter?: readonly Option[];
}

/** One row: what it shows per column, what it sorts by, and which option of each filter it has. */
export interface Row {
  readonly id: string;
  readonly name: string;
  readonly fork: boolean;
  readonly text: Readonly<Record<string, string>>;
  readonly sort: Readonly<Record<string, string | number>>;
  readonly tag: Readonly<Record<string, string>>;
}

/** What the person asked of one table: the words searched, the column sorted by, the options picked. */
export interface TableView {
  readonly query: string;
  readonly sort: { readonly key: string; readonly dir: 1 | -1 };
  readonly filters: Readonly<Record<string, string>>;
}

/** What the rows are made of. */
export interface RowData {
  readonly rooms: readonly Named<Room>[];
  readonly groups: readonly Named<Group>[];
  readonly workpieces: ReadonlyMap<string, Workpiece>;
  readonly archived: readonly ArchiveEntry[];
}

/** Rooms, groups and workpieces start by name, the archive with the newest entry. */
export function startView(tab: Tab): TableView {
  return {
    query: '',
    sort: tab === 'archive' ? { key: 'date', dir: -1 } : { key: 'name', dir: 1 },
    filters: {},
  };
}

/** Whether search or a filter narrows the table. */
export function narrowed(view: TableView): boolean {
  return view.query.trim() !== '' || Object.keys(view.filters).length > 0;
}

/** The columns of a tab, in the order the table shows them. */
export function columnsFor(tab: Tab, t: Texts): Column[] {
  const name = { key: 'name', label: t.colName };
  const created = { key: 'date', label: t.colCreated };

  switch (tab) {
    case 'rooms':
      return [
        name,
        {
          key: 'count',
          label: t.workpieces,
          filter: [
            { id: 'none', label: t.optEmpty },
            { id: 'some', label: t.optFilled },
          ],
        },
        created,
      ];
    case 'groups':
      return [
        name,
        {
          key: 'count',
          label: t.colMembers,
          filter: [
            { id: 'none', label: t.optNoMembers },
            { id: 'some', label: t.optSomeMembers },
          ],
        },
        created,
      ];
    case 'workpieces':
      return [
        name,
        {
          key: 'kind',
          label: t.colKind,
          filter: [
            { id: 'original', label: t.optOriginals },
            { id: 'fork', label: t.optForks },
          ],
        },
        {
          key: 'count',
          label: t.rooms,
          filter: [
            { id: 'none', label: t.optNoRoom },
            { id: 'some', label: t.optSomeRoom },
          ],
        },
        created,
      ];
    case 'archive':
      return [
        name,
        {
          key: 'kind',
          label: t.colKind,
          filter: [
            { id: 'room', label: t.glossRoom },
            { id: 'group', label: t.glossGroup },
            { id: 'workpiece', label: t.glossWorkpiece },
          ],
        },
        { key: 'date', label: t.colArchivedAt },
      ];
  }
}

/** Whether a row has anything to count, as the filters of the count columns tell them apart. */
function amount(count: number): string {
  return count === 0 ? 'none' : 'some';
}

/** The rows of a tab, unsorted and unfiltered. */
export function rowsFor(tab: Tab, t: Texts, data: RowData): Row[] {
  const day = new Intl.DateTimeFormat(t.locale, { dateStyle: 'medium' });
  const when = (iso: string) => ({ text: day.format(new Date(iso)), sort: iso });

  switch (tab) {
    case 'rooms':
      return data.rooms.map((room) => {
        const date = when(room.createdAt);
        const count = room.workpieces.length;
        return {
          id: room._id,
          name: room.name,
          fork: false,
          text: { name: room.name, count: `${count}`, date: date.text },
          sort: { name: room.name, count, date: date.sort },
          tag: { count: amount(count) },
        };
      });
    case 'groups':
      return data.groups.map((group) => {
        const date = when(group.createdAt);
        const count = group.members.length;
        return {
          id: group._id,
          name: group.name,
          fork: false,
          text: { name: group.name, count: `${count}`, date: date.text },
          sort: { name: group.name, count, date: date.sort },
          tag: { count: amount(count) },
        };
      });
    case 'workpieces':
      return [...data.workpieces.values()].map((workpiece) => {
        const date = when(workpiece.createdAt);
        const fork = workpiece.forkOf !== undefined;
        const count = data.rooms.filter((room) => room.workpieces.includes(workpiece._id)).length;
        return {
          id: workpiece._id,
          name: workpiece.name,
          fork,
          text: {
            name: workpiece.name,
            kind: fork ? t.kindFork : t.kindOriginal,
            count: roomCount(t, count),
            date: date.text,
          },
          sort: { name: workpiece.name, kind: fork ? 1 : 0, count, date: date.sort },
          tag: { kind: fork ? 'fork' : 'original', count: amount(count) },
        };
      });
    case 'archive':
      return data.archived.map((entry) => {
        const date = when(entry.archivedAt);
        const kind = kindName(t, entry.kind);
        return {
          id: entry._id,
          name: entry.name,
          fork: false,
          text: { name: entry.name, kind, date: date.text },
          sort: { name: entry.name, kind, date: date.sort },
          tag: { kind: entry.kind },
        };
      });
  }
}

/** The rows that match the search and every filter, leaving out the filter of one column if asked. */
export function narrow(rows: readonly Row[], view: TableView, except?: string): Row[] {
  const query = view.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      row.name.toLowerCase().includes(query) &&
      Object.entries(view.filters).every(([key, id]) => key === except || row.tag[key] === id),
  );
}

/** The rows by the column of the view; a stable sort, so equal rows keep their order. */
export function ordered(rows: readonly Row[], view: TableView): Row[] {
  const { key, dir } = view.sort;
  return rows.toSorted((a, b) => {
    const x = a.sort[key] ?? '';
    const y = b.sort[key] ?? '';
    const order =
      typeof x === 'number' && typeof y === 'number' ? x - y : `${x}`.localeCompare(`${y}`);
    return order * dir;
  });
}

/** How many rows an option would leave, with the search and the filters of the other columns. */
export function optionCount(
  rows: readonly Row[],
  view: TableView,
  key: string,
  id: string,
): number {
  return narrow(rows, view, key).filter((row) => row.tag[key] === id).length;
}
