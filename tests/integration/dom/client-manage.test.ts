import type { AddressInfo } from 'node:net';

import jwt from 'jsonwebtoken';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

// First, so the page is there before Lit loads.
import { page } from './page.ts';
import {
  CollabKitError,
  type CollabKitApi,
  type ManagementElement,
  type ManagementOpen,
  type ManagementOptions,
} from '../../../client/src/api.ts';
import { createCollabKitApi } from '../../../client/src/index.ts';
import '../../../client/src/manage/index.ts';
import { createTokenCheck } from '../../../src/auth/token.ts';
import { applyDefinitions } from '../../../src/db/apply.ts';
import { archiveDefinitions } from '../../../src/db/archive/definitions.ts';
import { connect, type Storage } from '../../../src/db/client.ts';
import { collectionDefinitions } from '../../../src/db/schemas.ts';
import { attachGateway, createWorkpieceHub, type Gateway } from '../../../src/realtime/index.ts';
import { createApi } from '../../../src/routes/index.ts';
import { createServer } from '../../../src/routes/server.ts';
import { waitFor } from '../yjs-client.ts';

const uri = process.env['MONGODB_URI'];
if (uri === undefined || uri === '') {
  throw new Error('MONGODB_URI is missing, start the database with npm run db:up');
}

const secret = 'geheimnis-des-werkzeugs';
const database = `collab_kit_client_manage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const silent = pino({ level: 'silent' });

/** The element as a tool sees it, and what a test waits on. */
type Management = HTMLElement & ManagementElement & { readonly updateComplete: Promise<boolean> };

let storage: Storage;
let gateway: Gateway;
let server: ReturnType<typeof createServer>;
let url: string;

// Alice is at the top and may everything, bob only what a grant gives him.
let alice: CollabKitApi;
let bob: CollabKitApi;

/** The library as this person, the name in the token with a capital. */
function as(actor: string, top = false): CollabKitApi {
  const name = `${actor[0]?.toUpperCase()}${actor.slice(1)}`;
  const token = jwt.sign({ sub: actor, name, ...(top ? { globalRole: 'ADMIN' } : {}) }, secret, {
    expiresIn: '15m',
  });
  return createCollabKitApi({ url, getToken: () => token });
}

/** Puts the element into the page as a tool would, and waits until it shows what CK gave. */
async function mount(ck: CollabKitApi, options: Partial<ManagementOptions> = {}) {
  const element = document.createElement('ck-management') as Management;
  // The archive is off unless a test turns it on, so most tests do.
  Object.assign(element, { archive: true, ...options });
  element.ck = ck;
  document.body.append(element);
  await settled(element);
  return element;
}

/** Waits until no call to CK is under way and what came back is drawn. */
async function settled(element: Management): Promise<void> {
  await element.updateComplete;
  expect(await waitFor(() => !element.hasAttribute('aria-busy'))).toBe(true);
  await element.updateComplete;
  // The parts draw themselves a turn later than the element that holds them.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function rootOf(element: Management): ShadowRoot {
  if (element.shadowRoot === null) {
    throw new Error('the element has no shadow root');
  }
  return element.shadowRoot;
}

/** Every element of the selector in this root and in the roots of the parts below it. */
function find(root: ParentNode, selector: string): Element[] {
  const found = [...root.querySelectorAll(selector)];
  for (const each of root.querySelectorAll('*')) {
    if (each.shadowRoot !== null) {
      found.push(...find(each.shadowRoot, selector));
    }
  }
  return found;
}

/** The text of this root with the text of the parts below it. */
function textIn(root: ParentNode): string {
  const parts = [...root.querySelectorAll('*')].flatMap((each) =>
    each.shadowRoot === null ? [] : [textIn(each.shadowRoot)],
  );
  return `${root.textContent ?? ''} ${parts.join(' ')}`;
}

/** All the element shows, as one line. */
function textOf(element: Management): string {
  return textIn(rootOf(element)).replaceAll(/\s+/g, ' ');
}

/** The first button with this text or this label. */
function button(element: Management, label: string): HTMLButtonElement {
  const found = find(rootOf(element), 'button').find(
    (each) => each.textContent?.trim() === label || each.getAttribute('aria-label') === label,
  );
  if (found === undefined) {
    throw new Error(`no button "${label}"`);
  }
  return found as HTMLButtonElement;
}

async function click(element: Management, label: string): Promise<void> {
  button(element, label).click();
  await settled(element);
}

/** Types into the open form and sends it. */
async function fill(element: Management, text: string): Promise<void> {
  const input = find(rootOf(element), 'form input[name=text]')[0] as HTMLInputElement | undefined;
  if (input === undefined) {
    throw new Error('no form open');
  }
  input.value = text;
  input.form?.dispatchEvent(new Event('submit', { cancelable: true }));
  await settled(element);
}

/** Opens the row of this name in the table, be it a workpiece or an entry of the archive. */
async function pickWorkpiece(element: Management, name: string): Promise<HTMLElement> {
  const item = (find(rootOf(element), 'tr.entry') as HTMLElement[]).find(
    (each) => each.querySelector('button')?.textContent?.trim() === name,
  );
  if (item === undefined) {
    throw new Error(`no workpiece "${name}"`);
  }
  item.click();
  await settled(element);
  return item;
}

/** Gives this group access to the shown room. */
async function give(element: Management, groupId: string): Promise<void> {
  const select = find(rootOf(element), 'select')[0] as HTMLSelectElement | undefined;
  if (select === undefined) {
    throw new Error('no group to give access to');
  }
  select.value = groupId;
  select.form?.dispatchEvent(new Event('submit', { cancelable: true }));
  await settled(element);
}

/** The German text of every right. */
const CHIPS: Record<string, string> = {
  see: 'Sehen',
  edit: 'Bearbeiten',
  plan: 'Planen',
};

/** Switches one right in the access card of this name; anonymous takes the way not yet chosen. */
async function toggle(element: Management, row: string, right: string): Promise<void> {
  const card = find(rootOf(element), 'ck-access-card').find(
    (each) => each.shadowRoot?.querySelector('.name')?.textContent?.trim() === row,
  )?.shadowRoot;
  const chip =
    right === 'anonymous'
      ? [...(card?.querySelectorAll('.seg button') ?? [])].find(
          (each) => each.getAttribute('aria-pressed') === 'false',
        )
      : [...(card?.querySelectorAll('.chip') ?? [])].find(
          (each) => each.textContent?.trim() === CHIPS[right],
        );
  if (!(chip instanceof HTMLElement)) {
    throw new Error(`no right "${right}" in the row "${row}"`);
  }
  chip.click();
  await settled(element);
}

beforeAll(async () => {
  storage = await connect({ uri, database });
  await applyDefinitions(storage.db, collectionDefinitions);
  await applyDefinitions(storage.archive, archiveDefinitions);

  const hub = createWorkpieceHub({ db: storage.db, logger: silent });
  const checkToken = createTokenCheck({
    key: secret,
    algorithm: 'HS256',
    top: { claim: 'globalRole', values: ['ADMIN'] },
  });
  server = createServer({
    logger: silent,
    api: createApi({
      db: storage.db,
      hub,
      checkToken,
      logger: silent,
      recheckAccess: () => gateway.recheck(),
    }),
  });
  gateway = attachGateway({ server, db: storage.db, hub, checkToken, logger: silent });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  alice = as('alice', true);
  bob = as('bob');
});

afterEach(() => {
  document.body.replaceChildren();
});

afterAll(async () => {
  await gateway.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await storage.db.dropDatabase();
  await storage.archive.dropDatabase();
  await storage.close();
  await page.happyDOM.close();
});

describe('<ck-management>', () => {
  it('lets one at the top create a room and a group and switch the rights of the group there', async () => {
    const element = await mount(alice);

    await click(element, 'Raum anlegen');
    await fill(element, 'Übung 3');
    const room = (await alice.me.rooms()).find((each) => each.name === 'Übung 3');
    expect(room).toBeDefined();

    await click(element, 'Gruppen');
    await click(element, 'Gruppe anlegen');
    await fill(element, 'Team A');
    const group = (await alice.groups.list()).find((each) => each.name === 'Team A');
    expect(group).toBeDefined();

    await click(element, 'Räume');
    await click(element, 'Übung 3');
    await give(element, group?._id ?? '');
    await toggle(element, 'Team A', 'edit');
    const scope = { kind: 'room', id: room?._id ?? '' };
    expect(await alice.grants.list({ scope })).toMatchObject([
      { groupId: group?._id, rights: ['see', 'edit'] },
    ]);

    // The last right does not go at once, the person is asked, and then the grant goes.
    await toggle(element, 'Team A', 'see');
    await toggle(element, 'Team A', 'edit');
    expect(textOf(element)).toContain('Das ist das letzte Recht.');
    expect(await alice.grants.list({ scope })).toMatchObject([{ rights: ['edit'] }]);
    await click(element, 'Ja, Zugriff entfernen');
    expect(await alice.grants.list({ scope })).toEqual([]);
    expect(textOf(element)).toContain('Noch keine Gruppe hat hier Zugriff.');
  });

  it('adds members through findPeople or by key, and removes them', async () => {
    const group = await alice.groups.create({ name: 'Team B' });
    const element = await mount(alice, {
      findPeople: async (text) =>
        text === 'bo'
          ? [{ actorId: 'bob', label: 'Bob' }]
          : text === 'c'
            ? [{ actorId: 'carol', label: 'Carol' }, { actorId: 'dave' }]
            : [],
    });
    await click(element, 'Gruppen');
    await click(element, 'Team B');

    // One found is taken at once, of several one is picked.
    await click(element, 'Mitglied aufnehmen');
    await fill(element, 'bo');
    await click(element, 'Mitglied aufnehmen');
    await fill(element, 'c');
    await click(element, 'Carol');
    expect((await alice.groups.get(group._id)).members).toEqual(['bob', 'carol']);
    // The name findPeople gave, its key beside it.
    const carol = find(rootOf(element), '.row').find(
      (row) => row.querySelector('.key')?.textContent === 'carol',
    );
    expect(carol?.textContent).toContain('Carol');

    await click(element, 'Mitglied aufnehmen');
    await fill(element, 'nobody');
    expect(textOf(element)).toContain('Niemand gefunden.');

    await click(element, 'Entlassen');
    expect((await alice.groups.get(group._id)).members).toEqual(['carol']);

    // Without findPeople the text is the key.
    const plain = await mount(alice);
    await click(plain, 'Gruppen');
    await click(plain, 'Team B');
    await click(plain, 'Mitglied aufnehmen');
    await fill(plain, 'erin');
    expect((await alice.groups.get(group._id)).members).toEqual(['carol', 'erin']);
  });

  it('shows one without manage what is there, and nothing to change it with', async () => {
    const room = await alice.rooms.create({ name: 'Übung 4' });
    const workpiece = await alice.workpieces.create({ name: 'Entwurf', roomId: room._id });
    const team = await alice.groups.create({ name: 'Team D', members: ['bob'] });
    await alice.grants.set({
      groupId: team._id,
      scope: { kind: 'room', id: room._id },
      rights: ['see'],
    });

    const element = await mount(bob);
    expect(textOf(element)).toContain('Übung 4');
    await click(element, 'Übung 4');
    const text = textOf(element);
    expect(text).toContain('Entwurf');
    // Archiv covers both the button and the tab.
    for (const absent of ['Raum anlegen', 'Umbenennen', 'Archiv', 'Zugriff der Gruppen']) {
      expect(text).not.toContain(absent);
    }

    // Opening is up to the tool; the element only says which.
    const opened = new Promise<ManagementOpen>((resolve) => {
      element.addEventListener(
        'ck-open',
        (event) => resolve((event as CustomEvent<ManagementOpen>).detail),
        { once: true },
      );
    });
    await click(element, 'Öffnen');
    expect((await opened).workpiece._id).toBe(workpiece._id);
  });

  it('creates a workpiece only with newWorkpiece, as the tool builds it, in the room', async () => {
    const room = await alice.rooms.create({ name: 'Übung 5' });

    const without = await mount(alice);
    await click(without, 'Übung 5');
    expect(textOf(without)).not.toContain('Werkstück anlegen');

    const element = await mount(alice, {
      newWorkpiece: (_room, name) => ({ name, contract: { format: 'test' } }),
    });
    await click(element, 'Übung 5');
    await click(element, 'Werkstück anlegen');
    await fill(element, 'Klassendiagramm');

    const [id] = (await alice.rooms.get(room._id)).workpieces;
    expect(await alice.workpieces.get(id ?? '')).toMatchObject({
      name: 'Klassendiagramm',
      contract: { format: 'test' },
    });
    expect(textOf(element)).toContain('Klassendiagramm');
  });

  it('offers creating a workpiece with edit at the room, not with manage alone', async () => {
    const room = await alice.rooms.create({ name: 'Übung 7' });
    const team = await alice.groups.create({ name: 'Team F', members: ['bob'] });
    const scope = { kind: 'room' as const, id: room._id };
    await alice.grants.set({ groupId: team._id, scope, rights: ['see', 'manage'] });

    const managing = await mount(bob, { newWorkpiece: (_room, name) => ({ name }) });
    await click(managing, 'Übung 7');
    expect(textOf(managing)).not.toContain('Werkstück anlegen');

    await alice.grants.set({ groupId: team._id, scope, rights: ['see', 'edit'] });
    const editing = await mount(bob, { newWorkpiece: (_room, name) => ({ name }) });
    await click(editing, 'Übung 7');
    await click(editing, 'Werkstück anlegen');
    await fill(editing, 'Entwurf');
    expect((await alice.rooms.get(room._id)).workpieces).toHaveLength(1);
  });

  it('switches whether a group writes anonymously, and keeps it while a right is switched', async () => {
    const room = await alice.rooms.create({ name: 'Übung 8' });
    const team = await alice.groups.create({ name: 'Team F', members: ['bob'] });
    const scope = { kind: 'room', id: room._id };
    await alice.grants.set({ groupId: team._id, scope, rights: ['see'] });

    const element = await mount(alice);
    await click(element, 'Übung 8');
    await toggle(element, 'Team F', 'anonymous');
    expect(await alice.grants.list({ scope })).toMatchObject([
      { rights: ['see'], anonymous: true },
    ]);

    await toggle(element, 'Team F', 'edit');
    expect(await alice.grants.list({ scope })).toMatchObject([
      { rights: ['see', 'edit'], anonymous: true },
    ]);
    await toggle(element, 'Team F', 'anonymous');
    const [open] = await alice.grants.list({ scope });
    expect(open?.anonymous).toBeUndefined();
  });

  it('shows the workpieces tab only with manage everywhere', async () => {
    const room = await alice.rooms.create({ name: 'Übung 11' });
    const team = await alice.groups.create({ name: 'Team H', members: ['bob'] });
    await alice.grants.set({
      groupId: team._id,
      scope: { kind: 'room', id: room._id },
      rights: ['see', 'manage'],
    });

    const element = await mount(bob);
    expect(() => button(element, 'Werkstücke')).toThrow();
  });

  it('shows every workpiece with its rooms, the groups there and its traces, and moves it', async () => {
    const first = await alice.rooms.create({ name: 'Ablage A' });
    const second = await alice.rooms.create({ name: 'Ablage B' });
    const workpiece = await alice.workpieces.create({ name: 'Modell', roomId: first._id });
    await alice.workpieces.fork(workpiece._id, { name: 'Modell, Abzweig' });
    await alice.workpieces.checkpoint(workpiece._id, { label: 'erster Stand' });
    const team = await alice.groups.create({ name: 'Team I' });
    await alice.grants.set({
      groupId: team._id,
      scope: { kind: 'room', id: first._id },
      rights: ['see', 'edit'],
    });

    const element = await mount(alice);
    await click(element, 'Werkstücke');
    const fork = await pickWorkpiece(element, 'Modell, Abzweig');
    expect(fork.textContent).toContain('Abzweig');
    expect(textOf(element)).toContain('Abzweig von Modell');
    expect(textOf(element)).toContain('Liegt in keinem Raum.');

    await click(element, 'Zurück zu Werkstücke');
    const item = await pickWorkpiece(element, 'Modell');
    expect(item.textContent).toContain('in einem Raum');
    const text = textOf(element);
    expect(text).toContain('Team I');
    expect(text).toContain('Ablage A');
    expect(text).toContain('Alice');

    // In the second room too, then out of the first.
    await give(element, second._id);
    expect((await alice.rooms.get(second._id)).workpieces).toContain(workpiece._id);
    await click(element, 'Zurück zu Werkstücke');
    expect(textOf(element)).toContain('in 2 Räumen');
    await pickWorkpiece(element, 'Modell');
    await click(element, 'Aus dem Raum nehmen');
    expect((await alice.rooms.get(first._id)).workpieces).not.toContain(workpiece._id);
    expect(textOf(element)).not.toContain('Team I');
  });

  it('jumps from a room to its group and its workpiece and back along the trail', async () => {
    const room = await alice.rooms.create({ name: 'Kette-Raum' });
    await alice.workpieces.create({ name: 'Kette-Stück', roomId: room._id });
    const team = await alice.groups.create({ name: 'Kette-Team' });
    await alice.grants.set({
      groupId: team._id,
      scope: { kind: 'room', id: room._id },
      rights: ['see'],
    });

    const element = await mount(alice);
    await click(element, 'Kette-Raum');

    // The group is one click away, and the tab changes with it.
    await click(element, 'Kette-Team');
    expect(button(element, 'Gruppen').getAttribute('aria-selected')).toBe('true');
    expect(find(rootOf(element), 'nav.trail')).toHaveLength(1);

    // From the group to the room again, by the link in the detail, not by the step of the trail.
    const links = find(rootOf(element), 'button').filter(
      (each) => each.textContent?.trim() === 'Kette-Raum',
    );
    (links.at(-1) as HTMLButtonElement).click();
    await settled(element);
    expect(button(element, 'Räume').getAttribute('aria-selected')).toBe('true');
    await click(element, 'Kette-Stück');
    expect(button(element, 'Werkstücke').getAttribute('aria-selected')).toBe('true');

    // Back goes step by step, naming where it leads.
    await click(element, 'Zurück zu Kette-Raum');
    expect(button(element, 'Räume').getAttribute('aria-selected')).toBe('true');
    await click(element, 'Zurück zu Kette-Team');
    expect(button(element, 'Gruppen').getAttribute('aria-selected')).toBe('true');
    await click(element, 'Zurück zu Kette-Raum');
    await click(element, 'Zurück zu Räume');
    expect(find(rootOf(element), 'tr.entry').length).toBeGreaterThan(0);
  });

  it('searches, filters with counts, sorts and resets the table', async () => {
    await alice.rooms.create({ name: 'Tab-Leer' });
    const full = await alice.rooms.create({ name: 'Tab-Voll' });
    await alice.workpieces.create({ name: 'Tab-Stück', roomId: full._id });

    const element = await mount(alice);
    const names = () =>
      (find(rootOf(element), 'tr.entry') as HTMLElement[]).map((row) =>
        row.querySelector('button')?.textContent?.trim(),
      );
    const search = async (query: string) => {
      const input = find(rootOf(element), 'input[type=search]')[0] as HTMLInputElement;
      input.value = query;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settled(element);
    };

    // The search narrows by name and says how many are left.
    await search('Tab-');
    expect(names()).toEqual(['Tab-Leer', 'Tab-Voll']);
    expect(textOf(element)).toMatch(/2 von \d+ Treffern/);

    // A filter counts what it would leave and narrows to it.
    await click(element, 'Filtern nach Werkstücke');
    await click(element, 'Mit Werkstücken (1)');
    expect(names()).toEqual(['Tab-Voll']);

    // Resetting takes the search and the filter away; sorting then turns the order round.
    await click(element, 'Zurücksetzen');
    expect(names().length).toBeGreaterThan(2);
    await click(element, 'Sortieren nach Name');
    await search('Tab-');
    expect(names()).toEqual(['Tab-Voll', 'Tab-Leer']);

    // Nothing found offers the way back.
    await search('gibt-es-nicht');
    expect(textOf(element)).toContain('Nichts gefunden.');
    await click(element, 'Suche und Filter zurücksetzen');
    expect(names()).toContain('Tab-Leer');
  });

  it('shows the first members of a long group and unfolds the rest on request', async () => {
    const members = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'];
    await alice.groups.create({ name: 'Team K', members });

    const element = await mount(alice);
    await click(element, 'Gruppen');
    await click(element, 'Team K');
    expect(find(rootOf(element), '.row')).toHaveLength(5);
    expect(textOf(element)).toContain('Mitglieder (7)');
    expect(textOf(element)).toContain('2 weitere ausgeblendet');

    await click(element, 'Alle 7 anzeigen ▾');
    expect(find(rootOf(element), '.row')).toHaveLength(7);
    await click(element, 'Weniger anzeigen ▴');
    expect(find(rootOf(element), '.row')).toHaveLength(5);
  });

  it('gives a group access in all rooms with a switch, and takes it away once asked', async () => {
    const team = await alice.groups.create({ name: 'Team L' });

    const element = await mount(alice);
    await click(element, 'Gruppen');
    await click(element, 'Team L');
    const switchOf = () => find(rootOf(element), '[role=switch]')[0] as HTMLElement;
    expect(switchOf().getAttribute('aria-checked')).toBe('false');

    switchOf().click();
    await settled(element);
    const [given] = await alice.grants.list({ groupId: team._id });
    expect(given).toMatchObject({ rights: ['see'] });
    expect(given?.scope).toBeUndefined();
    expect(textOf(element)).toContain('Alle Räume');

    // Switching off asks first, the access goes only once it is confirmed.
    switchOf().click();
    await settled(element);
    expect(textOf(element)).toContain('Damit entfällt der Zugriff');
    expect(await alice.grants.list({ groupId: team._id })).toHaveLength(1);
    await click(element, 'Ja, Zugriff entfernen');
    expect(await alice.grants.list({ groupId: team._id })).toEqual([]);
    expect(switchOf().getAttribute('aria-checked')).toBe('false');
  });

  it('creates a workpiece from the workpieces tab in the room picked, and shows it', async () => {
    const room = await alice.rooms.create({ name: 'Übung 12' });

    const element = await mount(alice, { newWorkpiece: (_room, name) => ({ name }) });
    await click(element, 'Werkstücke');
    await click(element, 'Werkstück anlegen');
    const choice = find(rootOf(element), 'ck-form select')[0] as HTMLSelectElement;
    choice.value = room._id;
    await fill(element, 'Einzelstück');

    const [id] = (await alice.rooms.get(room._id)).workpieces;
    expect(await alice.workpieces.get(id ?? '')).toMatchObject({ name: 'Einzelstück' });
    expect(textOf(element)).toContain('Einzelstück');

    // Without newWorkpiece the tool builds none, so there is nothing to offer.
    const plain = await mount(alice);
    await click(plain, 'Werkstücke');
    expect(() => button(plain, 'Werkstück anlegen')).toThrow();
  });

  it('tells a refusal of CK in its own words', async () => {
    const room = await alice.rooms.create({ name: 'Übung 6' });
    const team = await alice.groups.create({ name: 'Team E', members: ['bob'] });
    await alice.grants.set({
      groupId: team._id,
      scope: { kind: 'room', id: room._id },
      rights: ['see', 'manage'],
    });

    // Bob manages the room, but may only pass on what he holds himself.
    const element = await mount(bob);
    await click(element, 'Übung 6');
    await toggle(element, 'Team E', 'plan');
    expect(textOf(element)).toContain('Dafür fehlt dir das Recht.');
    expect(await alice.grants.list({ scope: { kind: 'room', id: room._id } })).toMatchObject([
      { rights: ['see', 'manage'] },
    ]);
  });

  it('shows a tab of the tool as its slot over the full width, and goes back to the own ones', async () => {
    const element = await mount(alice, { extraTabs: [{ id: 'import', label: 'Import' }] });
    const content = document.createElement('p');
    content.slot = 'import';
    element.append(content);

    const labels = find(rootOf(element), '.bar button').map((each) => each.textContent?.trim());
    expect(labels).toEqual(['Räume', 'Gruppen', 'Werkstücke', 'Archiv', 'Import']);

    await click(element, 'Import');
    expect(button(element, 'Import').getAttribute('aria-selected')).toBe('true');
    expect(button(element, 'Räume').getAttribute('aria-selected')).toBe('false');
    expect(rootOf(element).querySelector('.body')).toBeNull();
    expect(rootOf(element).querySelector('.extra slot')?.getAttribute('name')).toBe('import');

    await click(element, 'Räume');
    expect(rootOf(element).querySelector('.extra')).toBeNull();
    expect(rootOf(element).querySelector('.body')).not.toBeNull();
  });

  it('falls back to the own tabs when the tool takes its tab away', async () => {
    const element = await mount(alice, { extraTabs: [{ id: 'import', label: 'Import' }] });
    await click(element, 'Import');

    element.extraTabs = undefined;
    await settled(element);
    expect(() => button(element, 'Import')).toThrow();
    expect(rootOf(element).querySelector('.body')).not.toBeNull();
  });

  it('shows only the own tabs the tool chose, in their order, and moves off one it takes away', async () => {
    const element = await mount(alice, {
      tabs: ['archive', 'groups'],
      extraTabs: [{ id: 'import', label: 'Import' }],
    });
    const labels = () =>
      find(rootOf(element), '.bar button').map((each) => each.textContent?.trim());
    expect(labels()).toEqual(['Gruppen', 'Archiv', 'Import']);
    expect(button(element, 'Gruppen').getAttribute('aria-selected')).toBe('true');

    // The tool takes the open tab away: the first one left shows.
    element.tabs = ['archive'];
    await settled(element);
    expect(labels()).toEqual(['Archiv', 'Import']);
    expect(button(element, 'Archiv').getAttribute('aria-selected')).toBe('true');

    // No own tab is left: the tab of the tool shows.
    element.tabs = [];
    await settled(element);
    expect(labels()).toEqual(['Import']);
    expect(rootOf(element).querySelector('.extra slot')?.getAttribute('name')).toBe('import');
  });

  it('leaves the archive out without manage everywhere, even when the tool chose it', async () => {
    const element = await mount(bob, { tabs: ['groups', 'archive'] });
    const labels = find(rootOf(element), '.bar button').map((each) => each.textContent?.trim());
    expect(labels).toEqual(['Gruppen']);
    expect(button(element, 'Gruppen').getAttribute('aria-selected')).toBe('true');
  });

  it('archives a room, a group and a workpiece once asked, and restores or deletes them', async () => {
    const room = await alice.rooms.create({ name: 'Übung 13' });
    const group = await alice.groups.create({ name: 'Team M' });
    const workpiece = await alice.workpieces.create({ name: 'Altstück', roomId: room._id });
    const archivedIds = async () => (await alice.archive.list()).map((entry) => entry._id);

    // Each only once confirmed.
    const element = await mount(alice, { archiveDelete: true });
    await click(element, 'Übung 13');
    await click(element, 'Archivieren');
    expect(textOf(element)).toContain('Raum archivieren?');
    expect(await archivedIds()).not.toContain(room._id);
    await click(element, 'Ja, archivieren');
    expect(textOf(element)).toContain('Archiviert.');
    expect(textOf(element)).not.toContain('Übung 13');

    await click(element, 'Gruppen');
    await click(element, 'Team M');
    await click(element, 'Archivieren');
    await click(element, 'Ja, archivieren');

    await click(element, 'Werkstücke');
    await pickWorkpiece(element, 'Altstück');
    expect(() => button(element, 'Umbenennen')).toThrow();
    await click(element, 'Archivieren');
    expect(textOf(element)).toContain('Seine Abzweige gehen mit');
    await click(element, 'Ja, archivieren');
    expect(await archivedIds()).toEqual(
      expect.arrayContaining([room._id, group._id, workpiece._id]),
    );

    // The room comes back into its tab, the workpiece stays in the archive meanwhile.
    await click(element, 'Archiv');
    await pickWorkpiece(element, 'Übung 13');
    expect(textOf(element)).toContain('Raum · archiviert am');
    await click(element, 'Zurückholen');
    expect(textOf(element)).toContain('Zurückgeholt.');
    expect((await alice.rooms.get(room._id)).name).toBe('Übung 13');
    expect(textOf(element)).toContain('Altstück');

    // Gone for good only once asked again.
    await pickWorkpiece(element, 'Team M');
    await click(element, 'Endgültig löschen');
    expect(textOf(element)).toContain('Das lässt sich nicht rückgängig machen.');
    await click(element, 'Ja, endgültig löschen');
    expect(textOf(element)).toContain('Endgültig gelöscht.');
    expect(await archivedIds()).not.toContain(group._id);
    expect(textOf(element)).not.toContain('Team M');
  });

  it('hides deleting for good in the archive unless archiveDelete is true', async () => {
    const room = await alice.rooms.create({ name: 'Altraum' });
    await alice.rooms.archive(room._id);
    const element = await mount(alice);

    await click(element, 'Archiv');
    await pickWorkpiece(element, 'Altraum');
    expect(textOf(element)).toContain('Zurückholen');
    expect(() => button(element, 'Endgültig löschen')).toThrow();
  });

  it('offers deleting for good only where CK allows it, and says why one was refused', async () => {
    const room = await alice.rooms.create({ name: 'Sperrraum' });
    await alice.rooms.archive(room._id);

    // The option says yes, CK says no.
    const locked = {
      ...alice,
      archive: {
        ...alice.archive,
        capabilities: async () => ({ enabled: true, deleteEnabled: false, deleteAllowed: false }),
      },
    };
    const element = await mount(locked, { archiveDelete: true });
    await click(element, 'Archiv');
    await pickWorkpiece(element, 'Sperrraum');
    expect(textOf(element)).toContain('Zurückholen');
    expect(() => button(element, 'Endgültig löschen')).toThrow();

    // A refusal with a code is told in its own words.
    const refusing = {
      ...alice,
      archive: {
        ...alice.archive,
        remove: async () => {
          throw new CollabKitError(403, 'deleting for good is switched off', 'delete_disabled');
        },
      },
    };
    const second = await mount(refusing, { archiveDelete: true });
    await click(second, 'Archiv');
    await pickWorkpiece(second, 'Sperrraum');
    await click(second, 'Endgültig löschen');
    await click(second, 'Ja, endgültig löschen');
    expect(textOf(second)).toContain('Endgültiges Löschen ist auf diesem Server nicht erlaubt.');
  });

  it('shows no archive tab and no archive button unless archive is true', async () => {
    const room = await alice.rooms.create({ name: 'Altraum' });
    await alice.rooms.archive(room._id);
    await alice.rooms.create({ name: 'Neuraum' });
    const element = await mount(alice, { archive: false });

    expect(textOf(element)).not.toContain('Archiv');
    // The one live room is shown, with rename but without archiving.
    expect(textOf(element)).toContain('Neuraum');
    expect(() => button(element, 'Archivieren')).toThrow();
    expect(textOf(element)).not.toContain('Altraum');
  });

  it('takes the subtitle and leaves out the info box as the tool says', async () => {
    const subtitle = (element: Management) => find(rootOf(element), '.subtitle')[0]?.textContent;
    const infoButton = (element: Management) => find(rootOf(element), 'button.info')[0];

    const plain = await mount(alice);
    expect(subtitle(plain)).toContain('welche Gruppe in welchem Raum');
    expect(infoButton(plain)).toBeDefined();

    const own = await mount(alice, { intro: 'Set up your course.' });
    expect(subtitle(own)).toBe('Set up your course.');

    const bare = await mount(alice, { intro: '', info: false });
    expect(subtitle(bare)).toBeUndefined();
    expect(infoButton(bare)).toBeUndefined();
    expect(find(rootOf(bare), 'h1')).toHaveLength(1);
  });

  it('shows on reload a room the tool created elsewhere', async () => {
    const element = await mount(alice);
    await alice.rooms.create({ name: 'Von außen' });
    expect(textOf(element)).not.toContain('Von außen');

    await element.reload();
    await settled(element);
    expect(textOf(element)).toContain('Von außen');
  });
});
