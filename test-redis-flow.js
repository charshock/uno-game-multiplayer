// test-redis-flow.js
// Prueba del flujo completo create -> state -> join -> start -> state con un
// cliente @upstash/redis SIMULADO ESTRICTO. El mock replica el comportamiento
// REAL de la librería (verificado contra node_modules/@upstash/redis):
//   - `get()` DESERIALIZA automáticamente: si el valor almacenado es JSON
//     válido, devuelve un OBJETO (parseResponse -> parseJSON en el chunk real).
//     El mock anterior devolvía el string crudo y por eso NO detectaba el bug
//     de producción (JSON.parse doble -> SyntaxError -> fallback -> 404).
//   - `set(key, value, opts)`: valida firmas (key string, value string,
//     opts.ex number en segundos) y lanza TypeError si se usa mal.
//   - `del(key)`: devuelve 1 si borró, 0 si no.
// Ejecutar con: node test-redis-flow.js

const Module = require("module");

// ---- Mock ESTRICTO de @upstash/redis: almacenamiento en memoria + auto-deserialización ----
class StrictMockRedis {
  constructor(config) {
    this.store = new Map();
    this.config = config;
    if (!config || !config.url || !config.token) {
      throw new Error("StrictMockRedis: url y token requeridos");
    }
    // Fallos inyectados para probar resiliencia (0 = sin fallos)
    this.failNext = 0;
  }

  _maybeFail(op) {
    if (this.failNext > 0) {
      this.failNext--;
      const err = new Error(`fetch failed: simulated ${op} outage`);
      err.name = "TypeError";
      throw err;
    }
  }

  async get(key) {
    this._maybeFail("get");
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("StrictMockRedis: get() requiere key string no vacío");
    }
    const v = this.store.get(key);
    if (v === undefined) return null;
    // REPLICA parseResponse/parseJSON de @upstash/redis: auto-deserializa JSON.
    // Un string que es JSON válido vuelve como objeto, no como string.
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }

  async set(key, value, opts) {
    this._maybeFail("set");
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("StrictMockRedis: set() requiere key string no vacío");
    }
    if (typeof value !== "string") {
      throw new TypeError("StrictMockRedis: set() requiere value string");
    }
    if (opts !== undefined) {
      if (typeof opts !== "object" || opts === null) {
        throw new TypeError("StrictMockRedis: set() opts debe ser objeto");
      }
      if ("ex" in opts && typeof opts.ex !== "number") {
        throw new TypeError("StrictMockRedis: set() opts.ex debe ser number (segundos)");
      }
    }
    this.store.set(key, value);
    return "OK";
  }

  async del(key) {
    this._maybeFail("del");
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("StrictMockRedis: del() requiere key string no vacío");
    }
    return this.store.delete(key) ? 1 : 0;
  }
}

// Capturamos la instancia que crea game-state.js al cargarse
let mockInstance = null;

// Inyectar el mock en la resolución de módulos ANTES de cargar game-state.js
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@upstash/redis") {
    return {
      Redis: class extends StrictMockRedis {
        constructor(config) {
          super(config);
          mockInstance = this;
        }
      },
    };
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
  assert(mockInstance !== null, "debería haber capturado la instancia del mock");
  console.log("useRedis:", gs.useRedis, "(OK)");

  console.log("\n=== 0. REGRESIÓN: el bug de producción era JSON.parse doble ===");
  // Con la librería real, get() de un valor JSON devuelve un OBJETO.
  // El código viejo hacía JSON.parse(objeto) -> SyntaxError -> fallback -> 404.
  const fakeAutoDeserialized = { id: "TEST", players: [] }; // lo que devuelve get() real
  let oldPatternThrew = false;
  try {
    JSON.parse(fakeAutoDeserialized); // patrón VIEJO (buggy)
  } catch {
    oldPatternThrew = true;
  }
  assert(oldPatternThrew, "JSON.parse(objeto) debería lanzar (era la causa del 404)");
  console.log("Patrón viejo JSON.parse(objeto): lanza SyntaxError (confirmado, era el bug)");

  console.log("\n=== 1. Crear sala (debe guardar en Redis mock, no en memoria) ===");
  const resCreate = makeRes();
  await createHandler(reqPost({ username: "Ana" }, "/api/rooms/create"), resCreate);
  assert(resCreate.lastStatus() === 201, `crear debería dar 201, obtuve ${resCreate.lastStatus()}`);
  const { roomId, playerId: creatorId } = resCreate.lastJson();
  assert(roomId && roomId.length === 6, "roomId debería tener 6 caracteres");
  console.log("sala creada:", roomId, "creator:", creatorId);
  assert(gs.rooms.size === 0, "el Map de memoria debería estar vacío si Redis funciona");
  assert(mockInstance.store.has(`room:${roomId}`), "la sala debería estar en el store del mock");
  console.log("rooms (Map memoria) size: 0, store del mock tiene la sala (OK)");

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
  console.log("state OK: la sala SÍ se encuentra tras crear (parse tolerante funciona)");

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
  console.log("state tras iniciar OK: la sala SE encuentra");

  console.log("\n=== 6. Resiliencia: fallo transitorio + cooldown + recuperación ===");
  // Simulamos un fallo de red (como en Vercel): el fallback a memoria responde
  // y tras el cooldown (15s) Redis se reintenta solo, sin envenenar al contenedor.
  const realDateNow = Date.now;
  let fakeNow = realDateNow();
  Date.now = () => fakeNow;
  try {
    // Inyectar un fallo en la próxima operación del mock:
    mockInstance.failNext = 1;
    await gs.setRoom("FAILTEST", { id: "FAILTEST", players: [] });
    // El set falló -> fallback a memoria + cooldown activo
    assert(gs.rooms.has("FAILTEST"), "la sala debería quedar en memoria tras el fallo");
    assert(!mockInstance.store.has("room:FAILTEST"), "el store de Redis NO debería tener la sala (set falló)");

    // Durante el cooldown: getRoom usa memoria y la encuentra
    const foundDuringCooldown = await gs.getRoom("FAILTEST");
    assert(foundDuringCooldown !== null, "durante el cooldown, getRoom debería leer de memoria");
    console.log("fallo transitorio: fallback a memoria OK, sala encontrada durante cooldown");

    // Avanzar el reloj más allá del cooldown -> Redis se reintenta
    fakeNow += gs.REDIS_COOLDOWN_MS + 1000;
    await gs.setRoom("RECOVERED", { id: "RECOVERED", players: [] });
    assert(mockInstance.store.has("room:RECOVERED"), "tras el cooldown, setRoom debería escribir en Redis de nuevo");
    assert(!gs.rooms.has("RECOVERED"), "tras el cooldown, la sala NO debería ir a memoria");
    console.log("recuperación tras cooldown: Redis se reintentó y funcionó (sin envenenamiento permanente)");

    // El health reporta el último error real (sin token)
    const status = await gs.getStorageStatus();
    assert(status.reachable === true, "health: Redis debería estar alcanzable");
    assert(status.inCooldown === false, "health: ya no debería estar en cooldown");
    assert(status.lastError !== null && status.lastError.operation === "setRoom", `health: lastError debería registrar el fallo de setRoom, obtuve ${JSON.stringify(status.lastError)}`);
    assert(!status.lastError.message.includes("mock-token"), "lastError no debería exponer el token");
    console.log("health con lastError:", JSON.stringify({ reachable: status.reachable, lastError: status.lastError.operation }));
  } finally {
    Date.now = realDateNow;
  }

  console.log("\n=== CONCLUSIÓN ===");
  console.log("El flujo completo pasa con el mock ESTRICTO (auto-deserialización real).");
  console.log("La causa del 404 de producción era JSON.parse doble sobre el valor");
  console.log("ya deserializado por @upstash/redis. Corregido con parse tolerante");
  console.log("y cooldown en vez de latch permanente.");
}

main().catch((e) => {
  console.error("\nFALLO:", e.message);
  process.exit(1);
});
