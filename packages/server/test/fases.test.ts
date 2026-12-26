import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, type AppServer } from '../src/index.js';
import {
  TestClient,
  createRoom,
  emitAck,
  nextView,
  type RoomView,
} from './helpers.js';

// Pruebas de packs + modos (mentiroso / No Mercy) del servidor.
// Mismo patrón de clientes ws simulados que server.test.ts.

let server: AppServer;
let baseUrl: string;
const clients: TestClient[] = [];

async function connect(code: string): Promise<TestClient> {
  const client = await TestClient.connect(baseUrl, code);
  clients.push(client);
  return client;
}

interface GameEventLike {
  type: string;
  playerId?: string;
  challengerId?: string;
  lied?: boolean;
  card?: { id: string };
  announced?: unknown;
}

function nextEvents(
  socket: TestClient,
  pred: (events: GameEventLike[]) => boolean,
): Promise<GameEventLike[]> {
  return new Promise((resolve) => {
    const handler = (events: GameEventLike[]) => {
      if (pred(events)) {
        socket.off('game:events', handler);
        resolve(events);
      }
    };
    socket.on('game:events', handler);
  });
}

interface TestRoom {
  code: string;
  host: TestClient;
  hostId: string;
  guests: TestClient[];
  guestIds: string[];
}

async function makeRoom(names: string[]): Promise<TestRoom> {
  // POST /api/rooms crea la sala; el primero que entra es el anfitrión
  const created = await createRoom(baseUrl);
  expect(created.ok).toBe(true);
  const host = await connect(created.code);
  const hostAck = await emitAck<{ ok: boolean; code: string; playerId: string }>(
    host,
    'room:join',
    { name: names[0], avatar: '🦊' },
  );
  expect(hostAck.ok).toBe(true);
  const guests: TestClient[] = [];
  const guestIds: string[] = [];
  for (const name of names.slice(1)) {
    const g = await connect(created.code);
    const joined = await emitAck<{ ok: boolean; playerId: string }>(g, 'room:join', {
      name,
      avatar: '🐼',
    });
    expect(joined.ok).toBe(true);
    guests.push(g);
    guestIds.push(joined.playerId);
  }
  return { code: created.code, host, hostId: hostAck.playerId, guests, guestIds };
}

/** Configura como anfitrión y devuelve la vista resultante del anfitrión. */
async function configure(
  room: TestRoom,
  payload: unknown,
  pred: (v: RoomView) => boolean,
): Promise<RoomView> {
  // Predicado obligatorio: sin él, nextView podría capturar una vista
  // anterior aún en cola (p. ej. la del join) en vez de la de configurar.
  const viewPromise = nextView(room.host, pred);
  const ack = await emitAck(room.host, 'room:configure', payload);
  expect(ack.ok).toBe(true);
  return viewPromise;
}

beforeAll(async () => {
  server = createAppServer();
  const port = await server.listen(0);
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const c of clients) c.disconnect();
  await server.close();
});

describe('packs y modos en el lobby', () => {
  it('el anfitrión configura packs + modo mentiroso y la vista lo refleja', async () => {
    const room = await makeRoom(['Char', 'Ana']);

    // Un invitado no puede configurar
    const guestAck = await emitAck(room.guests[0], 'room:configure', {
      packs: { stack: true },
      modes: { liar: true },
    });
    expect(guestAck.ok).toBe(false);

    const guestViewPromise = nextView(
      room.guests[0],
      (v) => v.config.packs.stack && v.config.modes.liar,
    );
    const hostView = await configure(
      room,
      { packs: { stack: true, speed: true }, modes: { liar: true } },
      (v) => v.config.packs.stack && v.config.modes.liar,
    );
    expect(hostView.status).toBe('lobby');
    expect(hostView.config.packs).toEqual({
      stack: true,
      swap: false,
      reverse: false,
      speed: true,
    });
    expect(hostView.config.modes).toEqual({ liar: true, noMercy: false });

    // La configuración se difunde a todos, no solo al anfitrión
    const guestView = await guestViewPromise;
    expect(guestView.config).toEqual(hostView.config);
  });

  it('mentiroso y No Mercy son excluyentes: encender uno apaga el otro', async () => {
    const room = await makeRoom(['Char', 'Ana']);

    let view = await configure(
      room,
      { packs: { stack: true }, modes: { liar: true } },
      (v) => v.config.packs.stack && v.config.modes.liar && !v.config.modes.noMercy,
    );
    expect(view.config.modes).toEqual({ liar: true, noMercy: false });

    view = await configure(room, { modes: { noMercy: true } }, (v) => v.config.modes.noMercy);
    expect(view.config.modes).toEqual({ liar: false, noMercy: true });
    // Los packs se combinan con el modo: cambiar de modo no los apaga
    expect(view.config.packs.stack).toBe(true);

    view = await configure(
      room,
      { modes: { liar: true } },
      (v) => v.config.modes.liar && !v.config.modes.noMercy,
    );
    expect(view.config.modes).toEqual({ liar: true, noMercy: false });
    expect(view.config.packs.stack).toBe(true);

    // Apagar el modo activo no enciende el otro
    view = await configure(
      room,
      { modes: { liar: false } },
      (v) => v.config.packs.stack && !v.config.modes.liar && !v.config.modes.noMercy,
    );
    expect(view.config.modes).toEqual({ liar: false, noMercy: false });
  });

  it('partida con packs activados arranca y la vista trae speedRemaining/liarPending', async () => {
    const room = await makeRoom(['Char', 'Ana']);
    await configure(
      room,
      { packs: { stack: true, swap: true, reverse: true, speed: true } },
      (v) =>
        v.config.packs.stack && v.config.packs.swap && v.config.packs.reverse && v.config.packs.speed,
    );

    const viewsPromise = [room.host, room.guests[0]].map((s) =>
      nextView(s, (v) => v.status === 'playing'),
    );
    expect((await emitAck(room.host, 'game:start')).ok).toBe(true);
    const views = await Promise.all(viewsPromise);

    for (const v of views) {
      expect(v.config.packs).toEqual({ stack: true, swap: true, reverse: true, speed: true });
      expect(v.config.modes).toEqual({ liar: false, noMercy: false });
      expect(v.game).not.toBeNull();
      expect(typeof v.game!.speedRemaining).toBe('number');
      expect(v.game!.liarPending).toBeNull();
      expect(v.game!.topCardFaceDown).toBe(false);
      expect(v.game!.yourHand).toHaveLength(7);
      expect(v.players.map((p) => p.eliminated)).toEqual([false, false]);
    }
  });
});

// ---------- Modo mentiroso ----------

const SECRET_ID = 'carta-secreta-mentiroso';
const ANNOUNCED = { color: 'red', kind: 'number', value: 7 } as const;

/**
 * Sala de 2 jugadores en modo mentiroso, partida iniciada y estado forzado
 * para determinismo: manipulamos room.game directamente vía server.rooms
 * (el reparto real es aleatorio y no garantiza una carta conocida en mano).
 * - Anfitrión (turno): [azul 9 SECRETA, amarillo 1, amarillo 2]
 * - Invitada:          [verde 1, verde 3, verde 4]  (nada azul en su vista)
 * - Tope del descarte: rojo 5, color actual rojo.
 * Anunciar «rojo 7» bajando el azul 9 es una mentira clara y legal de anunciar.
 */
async function makeLiarScenario(): Promise<TestRoom> {
  const room = await makeRoom(['Char', 'Ana']);
  await configure(room, { modes: { liar: true } }, (v) => v.config.modes.liar);

  const viewsPromise = [room.host, room.guests[0]].map((s) =>
    nextView(s, (v) => v.status === 'playing'),
  );
  expect((await emitAck(room.host, 'game:start')).ok).toBe(true);
  await Promise.all(viewsPromise);

  const serverRoom = server.rooms.get(room.code)!;
  const game = serverRoom.state.game!;
  const hostPlayer = game.players.find((p) => p.id === room.hostId)!;
  const guestPlayer = game.players.find((p) => p.id === room.guestIds[0])!;
  hostPlayer.hand = [
    { id: SECRET_ID, color: 'blue', kind: 'number', value: 9 },
    { id: 'relleno-amarillo-1', color: 'yellow', kind: 'number', value: 1 },
    { id: 'relleno-amarillo-2', color: 'yellow', kind: 'number', value: 2 },
  ];
  guestPlayer.hand = [
    { id: 'relleno-verde-1', color: 'green', kind: 'number', value: 1 },
    { id: 'relleno-verde-3', color: 'green', kind: 'number', value: 3 },
    { id: 'relleno-verde-4', color: 'green', kind: 'number', value: 4 },
  ];
  game.discardPile = [{ id: 'tope-inicial', color: 'red', kind: 'number', value: 5 }];
  game.currentColor = 'red';
  game.turnIndex = game.players.findIndex((p) => p.id === room.hostId);
  game.direction = 1;
  game.pendingDraw = 0;
  game.pendingKind = null;
  game.phase = 'awaitingPlay';
  game.drawnCardId = null;
  game.unoWindow = null;
  game.liarPending = null;
  game.speedRemaining = 0;
  game.pendingWinnerId = null;
  game.roundWinnerId = null;
  return room;
}

/** El anfitrión baja la carta secreta boca abajo anunciando «rojo 7». */
async function playFaceDown(room: TestRoom): Promise<{ hostView: RoomView; guestView: RoomView }> {
  const hostViewPromise = nextView(room.host, (v) => v.game?.liarPending !== null);
  const guestViewPromise = nextView(room.guests[0], (v) => v.game?.liarPending !== null);
  const ack = await emitAck(room.host, 'game:action', {
    type: 'playFaceDown',
    cardId: SECRET_ID,
    announced: ANNOUNCED,
  });
  expect(ack).toEqual({ ok: true });
  const [hostView, guestView] = await Promise.all([hostViewPromise, guestViewPromise]);
  return { hostView, guestView };
}

describe('modo mentiroso', () => {
  it('bajar boca abajo no filtra la carta real a otro jugador: solo se ve el anuncio', async () => {
    const room = await makeLiarScenario();

    // legalCardIds incluye las cartas jugables boca abajo (playFaceDown)
    const serverRoom = server.rooms.get(room.code)!;
    const hostViewBefore = serverRoom.buildView(room.hostId, '¡Una!') as RoomView;
    expect(hostViewBefore.game!.legalCardIds).toContain(SECRET_ID);

    // Capturar TODOS los eventos que reciba la invitada durante la jugada
    const guestEvents: GameEventLike[][] = [];
    const collect = (events: GameEventLike[]) => guestEvents.push(events);
    room.guests[0].on('game:events', collect);

    const { hostView, guestView } = await playFaceDown(room);
    room.guests[0].off('game:events', collect);

    // Vista de la OTRA jugadora: anuncio visible, carta real invisible
    expect(guestView.game!.topCardFaceDown).toBe(true);
    expect(guestView.game!.topCard).toEqual({
      id: 'face-down',
      color: 'red',
      kind: 'number',
      value: 7,
    });
    expect(guestView.game!.liarPending).toEqual({
      playerId: room.hostId,
      announced: ANNOUNCED,
      isLastCard: false,
    });
    expect(guestView.players.find((p) => p.id === room.hostId)?.cardCount).toBe(2);
    expect(guestView.players.map((p) => p.eliminated)).toEqual([false, false]);

    // Evidencia de no-filtración: la vista COMPLETA serializada de la
    // invitada no contiene ni el id ni el color de la carta real (azul 9;
    // su mano es verde y el anuncio es rojo, así que «blue» no debe salir).
    const serializedGuest = JSON.stringify(guestView);
    expect(serializedGuest).not.toContain(SECRET_ID);
    expect(serializedGuest).not.toContain('blue');

    // Tampoco los eventos difundidos a la invitada filtran la carta real
    expect(guestEvents.length).toBeGreaterThan(0);
    const serializedEvents = JSON.stringify(guestEvents);
    expect(serializedEvents).not.toContain(SECRET_ID);
    expect(serializedEvents).not.toContain('blue');
    const liarPlayed = guestEvents.flat().find((e) => e.type === 'liarPlayed');
    expect(liarPlayed).toBeTruthy();
    expect(liarPlayed!.playerId).toBe(room.hostId);
    expect(liarPlayed!.announced).toEqual(ANNOUNCED);
    expect(liarPlayed!.card).toBeUndefined();

    // Ni siquiera la vista de quien bajó la carta trae la carta real como tope
    expect(hostView.game!.topCardFaceDown).toBe(true);
    expect(hostView.game!.topCard.id).toBe('face-down');
    expect(JSON.stringify(hostView)).not.toContain(SECRET_ID);
  });

  it('el reto revela la carta: llega liarRevealed con la carta real y lied=true', async () => {
    const room = await makeLiarScenario();
    await playFaceDown(room);

    const hostEventsPromise = nextEvents(room.host, (evts) =>
      evts.some((e) => e.type === 'liarRevealed'),
    );
    const guestEventsPromise = nextEvents(room.guests[0], (evts) =>
      evts.some((e) => e.type === 'liarRevealed'),
    );
    const guestViewPromise = nextView(room.guests[0], (v) => v.game?.liarPending === null);

    // La invitada (siguiente turno) reta; el servidor impone su identidad
    const ack = await emitAck(room.guests[0], 'game:action', { type: 'challengeLiar' });
    expect(ack).toEqual({ ok: true });

    for (const events of await Promise.all([hostEventsPromise, guestEventsPromise])) {
      const revealed = events.find((e) => e.type === 'liarRevealed')!;
      expect(revealed.playerId).toBe(room.hostId);
      expect(revealed.challengerId).toBe(room.guestIds[0]);
      expect(revealed.lied).toBe(true);
      expect(revealed.card?.id).toBe(SECRET_ID);
    }

    const guestView = await guestViewPromise;
    expect(guestView.game!.liarPending).toBeNull();
    expect(guestView.game!.topCardFaceDown).toBe(false);
  });
  it('sin reto: la ventana cierra, vale el anuncio y la carta sigue oculta', async () => {
    const room = await makeLiarScenario();
    await playFaceDown(room);

    // La invitada no reta: roba. La ventana cierra con liarAccepted y la
    // carta boca abajo sigue arriba sin revelarse en ninguna vista.
    const eventsPromise = nextEvents(room.guests[0], (evts) =>
      evts.some((e) => e.type === 'liarAccepted'),
    );
    const viewPromise = nextView(
      room.guests[0],
      (v) => v.game?.liarPending === null && v.game?.lastLiar?.outcome === 'unchallenged',
    );
    const ack = await emitAck(room.guests[0], 'game:action', { type: 'drawCard' });
    expect(ack).toEqual({ ok: true });

    const events = await eventsPromise;
    const accepted = events.find((e) => e.type === 'liarAccepted')!;
    expect(accepted.playerId).toBe(room.hostId);
    expect(accepted.announced).toEqual(ANNOUNCED);
    expect(JSON.stringify(events)).not.toContain(SECRET_ID);

    const view = await viewPromise;
    expect(view.game!.topCardFaceDown).toBe(true);
    expect(view.game!.topCard).toEqual({
      id: 'face-down',
      color: 'red',
      kind: 'number',
      value: 7,
    });
    expect(view.game!.lastLiar?.card).toBeNull();
    expect(JSON.stringify(view)).not.toContain(SECRET_ID);
  });

});
