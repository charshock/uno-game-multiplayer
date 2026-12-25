// test-redis-flow.js
// Prueba del flujo completo create -> state -> join -> start -> state con un
// cliente @upstash/redis SIMULADO (mock en memoria). Sirve para aislar la
// lógica de código de un posible fallo de Redis en producción:
//   - Si el flujo PASA con Redis simulado, la lógica de claves/lectura es correcta
//     y el 404 de producción se debe a que Redis real falla (el fallback a memoria
//     es por-contenedor y no comparte datos entre invocaciones serverless).
//   - Si el flujo FALLA con Redis simulado, hay un bug de código que corregir.
// Ejecutar con: node test-redis-flow.js

const Module = require("module");

// ---- Mock de @upstash/redis: almacenamiento en memoria con la misma API ----
class MockRedis {
  constructor(config) {
    this.store = new Map();
    this.config = config;
    if (!config || !config.url || !config.token) {
      throw new Error("MockRedis: url y token requeridos");
    }
  }
  async get(key) {
    const v = this.store.get(key);
    return v === undefined ? null : v;
  }
  async set(key, value) {
    this.store.set(key, value);
    return "OK";
  }
  async del(key) {
    return this.store.delete(key) ? 1 : 0;
  }
}

// Inyectar el mock en la resolución de módulos ANTES de cargar game-state.js
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@upstash/redis") {
    return { Redis: MockRedis };
  }
  return originalLoad.apply(this, arguments);
};

// Habilitar la rama Redis con env vars (el mock ignora la validez de las creds)
process.env.UPSTASH_REDIS_REST_URL = "https://mock.upstash.io";
process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";

// Limpiar cache para que game-state.js se recargue usando el mock
for (const key of Object.keys(require.cache)) {
  if (key.includes("uno-game-plan")) delete require.cache[key];
}

const gs = require("./shared/game-state.js");
const createHandler = require("./api/rooms/create.js");
const joinHandler = require("./api/rooms/join.js");
const startHandler = require("./api/rooms/start.js");
const gameHandler = require("./api/game.js");

// ---- Helpers req/res mock ----
function makeRes() {
  const calls = [];
  const res = {
    status(code) { calls.push({ status: code }); return res; },
    json(body) { calls.push({ json: body }); return res; },
    end() { calls.push({ end: true }); return res; },
  };
  res.calls = calls;
  res.lastStatus = () => { const s = calls.filter((c) => c.status).pop(); return s ? s.status : null; };
  res.lastJson = () => { const j = calls.filter((c) => c.json).pop(); return j ? j.json : null; };
  return res;
}
function reqPost(body, url) {
  return { method: "POST", url: url || "/api/test", body, on: undefined };
}
function reqGet(url, query) {
  return { method: "GET", url, query: query || {}, body: undefined, on: undefined };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  console.log("=== Verificación previa: la rama Redis está activa ===");
  assert(gs.useRedis === true, "useRedis debería ser true con env vars + mock");
  console.log("useRedis:", gs.useRedis, "(OK)");

  console.log("\n=== 1. Crear sala (debe guardar en Redis mock, no en memoria) ===");
  const resCreate = makeRes();
  await createHandler(reqPost({ username: "Ana" }, "/api/rooms/create"), resCreate);
  assert(resCreate.lastStatus() === 201, `crear debería dar 201, obtuve ${resCreate.lastStatus()}`);
  const { roomId, playerId: creatorId } = resCreate.lastJson();
  assert(roomId && roomId.length === 6, "roomId debería tener 6 caracteres");
  console.log("sala creada:", roomId, "creator:", creatorId);
  // Con Redis activo, el Map de memoria NO debería usarse para almacenar
  console.log("rooms (Map memoria) size:", gs.rooms.size, "(debería ser 0 si Redis funciona)");

  console.log("\n=== 2. GET /api/game/state justo después de crear (bug 1 reportado) ===");
  const resState1 = makeRes();
  await gameHandler(
    reqGet(`/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }),
    resState1
  );
  assert(resState1.lastStatus() === 200, `state debería dar 200, obtuve ${resState1.lastStatus()} (${JSON.stringify(resState1.lastJson())})`);
  const state1 = resState1.lastJson();
  assert(state1.ok === true, "state.ok debería ser true");
  assert(state1.status === "waiting", "status debería ser waiting");
  console.log("state OK: la sala SÍ se encuentra tras crear (lógica de Redis correcta)");

  console.log("\n=== 3. Unirse a la sala ===");
  const resJoin = makeRes();
  await joinHandler(reqPost({ roomId, username: "Beto" }, "/api/rooms/join"), resJoin);
  assert(resJoin.lastStatus() === 200, `join debería dar 200, obtuve ${resJoin.lastStatus()}`);
  const guestId = resJoin.lastJson().playerId;
  console.log("jugador unido:", guestId);

  console.log("\n=== 4. Iniciar partida (bug 2 reportado) ===");
  const resStart = makeRes();
  await startHandler(reqPost({ roomId, playerId: creatorId }, "/api/rooms/start"), resStart);
  assert(resStart.lastStatus() === 200, `start debería dar 200, obtuve ${resStart.lastStatus()} (${JSON.stringify(resStart.lastJson())})`);
  assert(resStart.lastJson().status === "playing", "status debería ser playing tras iniciar");
  console.log("partida iniciada OK");

  console.log("\n=== 5. GET /api/game/state tras iniciar (bug 2 reportado) ===");
  const resState2 = makeRes();
  await gameHandler(
    reqGet(`/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }),
    resState2
  );
  assert(resState2.lastStatus() === 200, `state tras iniciar debería dar 200, obtuve ${resState2.lastStatus()}`);
  const state2 = resState2.lastJson();
  assert(state2.status === "playing", "state.status debería ser playing");
  assert(state2.gameState && state2.gameState.topCard, "state debería tener gameState.topCard");
  console.log("state tras iniciar OK: la sala SE encuentra (lógica de Redis correcta)");

  console.log("\n=== CONCLUSIÓN ===");
  console.log("El flujo completo pasa con Redis simulado.");
  console.log("La lógica de claves (room:<id>) y lectura/escritura es correcta.");
  console.log("Si en producción create funciona pero state da 404, la causa es que");
  console.log("Redis real falla y el fallback a memoria es por-contenedor (no comparte");
  console.log("datos entre la invocación de create y la de state).");
}

main().catch((e) => {
  console.error("\nFALLO:", e.message);
  process.exit(1);
});
