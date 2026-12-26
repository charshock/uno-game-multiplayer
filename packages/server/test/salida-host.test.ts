import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, type AppServer } from '../src/index.js';
import {
  TestClient,
  createRoom,
  emitAck,
  nextView,
  type RoomView,
} from './helpers.js';

// Salida y regreso del anfitrión (error reportado por Char): salir al
// menú o desconectarse conserva el asiento y el token; mientras el
// dueño está fuera otro conectado es anfitrión interino, y al regresar
// recupera su rol y su mano. Solo la expulsión impide volver.

let server: AppServer;
let baseUrl: string;
const clients: TestClient[] = [];

async function connect(code: string): Promise<TestClient> {
  const client = await TestClient.connect(baseUrl, code);
  clients.push(client);
  return client;
}

interface Joined {
  client: TestClient;
  playerId: string;
  token: string;
}

async function join(code: string, name: string, avatar: string, token?: string): Promise<Joined> {
  const client = await connect(code);
  const ack = await emitAck<{ ok: boolean; playerId: string; token: string; error?: string }>(
    client,
    'room:join',
    { name, avatar, ...(token ? { token } : {}) },
  );
  expect(ack.ok, ack.error).toBe(true);
  return { client, playerId: ack.playerId, token: ack.token };
}

async function makeRoom(): Promise<{ code: string; host: Joined; guest: Joined }> {
  const created = await createRoom(baseUrl);
  expect(created.ok).toBe(true);
  const host = await join(created.code, 'Char', '🦊');
  const guest = await join(created.code, 'Ana', '🐼');
  await nextView(host.client, (v) => v.players.length === 2);
  return { code: created.code, host, guest };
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

describe('salida y regreso del anfitrión', () => {
  it('en lobby: salir conserva asiento, la invitada queda interina y el host recupera el rol', async () => {
    const { code, host, guest } = await makeRoom();

    // Regla de casa visible y activada por defecto para todos.
    const initial = await nextView(guest.client, (v) => v.players.length === 2);
    expect(initial.config.houseRules.drawUntilPlayable).toBe(true);
    expect(initial.hostId).toBe(host.playerId);
    expect(initial.ownerHostId).toBe(host.playerId);

    const guestSeesInterim = nextView(
      guest.client,
      (v) => v.hostId === guest.playerId
        && v.players.some((p) => p.id === host.playerId && !p.connected),
    );
    expect((await emitAck(host.client, 'room:leave')).ok).toBe(true);
    const interimView = await guestSeesInterim;
    // El asiento del host sigue en la sala, desconectado, como dueño.
    const hostSeat = interimView.players.find((p) => p.id === host.playerId)!;
    expect(hostSeat.isOwnerHost).toBe(true);
    expect(hostSeat.isHost).toBe(false);
    expect(interimView.players.find((p) => p.id === guest.playerId)?.isHost).toBe(true);

    // La interina puede configurar (p. ej. apagar la regla de casa)…
    const guestSeesConfig = nextView(
      guest.client,
      (v) => v.config.houseRules.drawUntilPlayable === false,
    );
    expect((await emitAck(guest.client, 'room:configure', {
      houseRules: { drawUntilPlayable: false },
    })).ok).toBe(true);
    await guestSeesConfig;
    // …pero no puede expulsar al dueño ausente.
    const kickOwner = await emitAck(guest.client, 'host:kick', { targetId: host.playerId });
    expect(kickOwner.ok).toBe(false);

    // El host regresa con su código + token: mismo asiento, rol de vuelta.
    const hostBack = await join(code, 'Char', '🦊', host.token);
    expect(hostBack.playerId).toBe(host.playerId);
    const hostView = await nextView(
      hostBack.client,
      (v) => v.hostId === host.playerId && v.players.length === 2,
    );
    expect(hostView.config.houseRules.drawUntilPlayable).toBe(false);
    expect(hostView.players.find((p) => p.id === host.playerId)?.connected).toBe(true);
    // Y la invitada ya no es anfitriona.
    const guestView = await nextView(guest.client, (v) => v.hostId === host.playerId);
    expect(guestView.players.find((p) => p.id === guest.playerId)?.isHost).toBe(false);
  });

  it('en partida: cerrar la pestaña y volver con el código recupera mano y rol', async () => {
    const { code, host, guest } = await makeRoom();
    const playing = Promise.all([
      nextView(host.client, (v) => v.status === 'playing'),
      nextView(guest.client, (v) => v.status === 'playing'),
    ]);
    expect((await emitAck(host.client, 'game:start')).ok).toBe(true);
    const [hostView] = await playing;
    const handBefore = hostView.game!.yourHand.map((c) => c.id).sort();

    // Cierra la pestaña: la invitada queda de interina, el asiento sigue.
    const guestSeesInterim = nextView(
      guest.client,
      (v) => v.status === 'playing' && v.hostId === guest.playerId
        && v.players.some((p) => p.id === host.playerId && !p.connected),
    );
    host.client.disconnect();
    await guestSeesInterim;

    // Sin token no se entra a media partida (como un extraño)…
    const stranger = await connect(code);
    const rejected = await emitAck(stranger, 'room:join', { name: 'Char', avatar: '🦊' });
    expect(rejected.ok).toBe(false);
    stranger.disconnect();

    // …pero con el token guardado recupera su misma mano y su rol.
    const hostBack = await join(code, 'Char', '🦊', host.token);
    expect(hostBack.playerId).toBe(host.playerId);
    const backView = await nextView(
      hostBack.client,
      (v) => v.status === 'playing' && v.hostId === host.playerId,
    );
    expect(backView.game!.yourHand.map((c) => c.id).sort()).toEqual(handBefore);

    // Salir al menú a media partida tampoco pierde el asiento.
    const guestSeesOut = nextView(
      guest.client,
      (v) => v.hostId === guest.playerId
        && v.players.some((p) => p.id === host.playerId && !p.connected),
    );
    expect((await emitAck(hostBack.client, 'room:leave')).ok).toBe(true);
    await guestSeesOut;
    const hostAgain = await join(code, 'Char', '🦊', host.token);
    const againView = await nextView(
      hostAgain.client,
      (v) => v.status === 'playing' && v.hostId === host.playerId,
    );
    expect(againView.game!.yourHand.map((c) => c.id).sort()).toEqual(handBefore);
  });

  it('la interina puede iniciar la partida con el dueño fuera y él entra a su mano', async () => {
    const { code, host, guest } = await makeRoom();
    const guestSeesInterim = nextView(guest.client, (v) => v.hostId === guest.playerId);
    expect((await emitAck(host.client, 'room:leave')).ok).toBe(true);
    await guestSeesInterim;

    const guestPlaying = nextView(guest.client, (v) => v.status === 'playing');
    expect((await emitAck(guest.client, 'game:start')).ok).toBe(true);
    const guestView = await guestPlaying;
    expect(guestView.players).toHaveLength(2);

    const hostBack = await join(code, 'Char', '🦊', host.token);
    const hostView = await nextView(
      hostBack.client,
      (v) => v.status === 'playing' && v.hostId === host.playerId,
    );
    expect(hostView.game!.yourHand).toHaveLength(7);
  });

  it('expulsar sí impide volver con el token', async () => {
    const { code, host, guest } = await makeRoom();
    const kicked = new Promise<void>((resolve) => {
      guest.client.once('room:kicked', () => resolve());
    });
    expect((await emitAck(host.client, 'host:kick', { targetId: guest.playerId })).ok).toBe(true);
    await kicked;

    const back = await connect(code);
    const ack = await emitAck(back, 'room:join', {
      name: 'Ana', avatar: '🐼', token: guest.token,
    });
    expect(ack.ok).toBe(false);
    expect(ack.error).toContain('sacó');
    back.disconnect();
  });
});
