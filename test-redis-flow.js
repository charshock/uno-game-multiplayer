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
    this.failNext = 0; // próximos N fallos en CUALQUIER operación
    this.failCounts = { get: 0, set: 0, del: 0 }; // fallos por tipo de operación
  }

  // Inyecta `times` fallos en una operación concreta (get/set/del) sin tocar
  // las demás: permite fallar SOLO la escritura (setRoom) dejando las lecturas
  // funcionales, para probar el fail-loud del lado escritor aisladamente.
  failOp(op, times = 1) {
    if (!(op in this.failCounts)) {
      throw new Error(`failOp: operación desconocida '${op}'`);
    }
    this.failCounts[op] += times;
  }

  _maybeFail(op) {
    if (this.failNext > 0) {
      this.failNext--;
      const err = new Error(`fetch failed: simulated ${op} outage`);
      err.name = "TypeError";
      throw err;
    }
    if (this.failCounts[op] > 0) {
      this.failCounts[op]--;
      const err = new Error(`fetch failed: simulated ${op} outage (op-specific)`);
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
  // Respuesta de start SANEADA (misma proyección segura que state/poll, antes
  // traía las manos CRUDAS de todos): gameState sin players/deck, players con
  // handSize y myHand con la mano propia del creador.
  const startBody = resStart.lastJson();
  assert(!("deck" in startBody.gameState) && !("players" in startBody.gameState), "start: gameState saneado (sin deck ni players)");
  for (const p of startBody.players) {
    assert(!("hand" in p) && typeof p.handSize === "number", `start: players saneados (${p.username})`);
  }
  assert(Array.isArray(startBody.myHand) && startBody.myHand.length === 7, `start: myHand propio con 7 cartas, obtuve ${startBody.myHand && startBody.myHand.length}`);
  // activeColor: color vigente inicial (la superior nunca es comodín al iniciar).
  assert(typeof startBody.gameState.activeColor === "string" && startBody.gameState.activeColor !== "wild", `start: activeColor inicial debe ser un color real, obtuve '${startBody.gameState.activeColor}'`);
  assert(startBody.gameState.activeColor === startBody.gameState.topCard.color, "start: activeColor debe coincidir con el color de la superior");
  console.log("partida iniciada OK (respuesta saneada: myHand propio + handSize ajenos + activeColor)");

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

  console.log("\n=== 6. Escrituras a prueba de fallos: reintentos + recuperación ===");
  // Simulamos fallos de red (como en Vercel). Las ESCRITURAS reintentan Redis
  // internamente (WRITE_MAX_ATTEMPTS con backoff 200/400/800ms) antes de
  // rendirse; si se rinden, NO aceptan la memoria (sala fantasma) y devuelven
  // ok:false para que el handler responda 503 (fail-loud).
  const realDateNow = Date.now;
  let fakeNow = realDateNow();
  Date.now = () => fakeNow;
  try {
    // 6a. Fallo transitorio ÚNICO en el set: absorbido por el reintento.
    // El usuario nunca lo nota: la sala nace en Redis y setRoom reporta ok.
    mockInstance.failOp("set", 1);
    const r1 = await gs.setRoom("FAILTEST", { roomId: "FAILTEST", players: [] });
    assert(r1.ok === true, `setRoom debería recuperarse con reintento, obtuve ${JSON.stringify(r1)}`);
    assert(r1.attempts === 2, `debería tener éxito en el intento 2, obtuve ${r1.attempts}`);
    assert(mockInstance.store.has("room:FAILTEST"), "la sala debería estar en Redis tras el reintento");
    assert(!gs.rooms.has("FAILTEST"), "la sala NO debería ir a memoria (sin fantasmas)");
    assert(gs.isStorageDegraded() === false, "un fallo absorbido por reintento no degrada el almacenamiento");
    console.log("6a. fallo transitorio absorbido por reintento: ok en intento 2, sala en Redis, sin degradación");

    // 6b. Fallo sostenido (todos los intentos fallan): ok:false y NINGÚN
    // fantasma: la sala no queda en Redis ni en la memoria de este contenedor.
    mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
    const r2 = await gs.setRoom("GHOSTTEST", { roomId: "GHOSTTEST", players: [] });
    assert(r2.ok === false, `setRoom debería reportar ok:false tras agotar reintentos, obtuve ${JSON.stringify(r2)}`);
    assert(r2.attempts === gs.WRITE_MAX_ATTEMPTS, `debería intentar ${gs.WRITE_MAX_ATTEMPTS} veces, obtuve ${r2.attempts}`);
    assert(!mockInstance.store.has("room:GHOSTTEST"), "la sala NO debería estar en Redis (la escritura falló)");
    assert(!gs.rooms.has("GHOSTTEST"), "la sala NO debería estar en memoria tampoco (sin sala fantasma)");
    assert(gs.isStorageDegraded() === true, "el fallo sostenido degrada el almacenamiento (lecturas -> 503)");
    console.log("6b. fallo sostenido: ok:false, sin fantasma en memoria, almacenamiento degradado para lecturas");

    // 6c. Recuperación: pasado el backoff de 2s del primer fallo lógico, las
    // escrituras vuelven a Redis (sin envenenamiento permanente).
    fakeNow += gs.REDIS_RETRY_BASE_MS + 100;
    const r3 = await gs.setRoom("RECOVERED", { roomId: "RECOVERED", players: [] });
    assert(r3.ok === true, `tras el backoff, setRoom debería funcionar, obtuve ${JSON.stringify(r3)}`);
    assert(mockInstance.store.has("room:RECOVERED"), "tras la recuperación, setRoom debería escribir en Redis");
    assert(!gs.rooms.has("RECOVERED"), "tras la recuperación, la sala NO debería ir a memoria");
    console.log("6c. recuperación: Redis se reintentó y funcionó (sin envenenamiento permanente)");

    // 6d. El health reporta el último error real (sin token) y cuántos
    // intentos físicos lo originaron.
    const status = await gs.getStorageStatus();
    assert(status.reachable === true, "health: Redis debería estar alcanzable");
    assert(status.inCooldown === false, "health: ya no debería estar en cooldown");
    assert(status.lastError !== null && status.lastError.operation === "setRoom", `health: lastError debería registrar el fallo de setRoom, obtuve ${JSON.stringify(status.lastError)}`);
    assert(status.lastError.attempts === gs.WRITE_MAX_ATTEMPTS, `lastError debería conservar los intentos físicos (${gs.WRITE_MAX_ATTEMPTS}), obtuve ${status.lastError.attempts}`);
    assert(!status.lastError.message.includes("mock-token"), "lastError no debería exponer el token");
    console.log("6d. health con lastError:", JSON.stringify({ reachable: status.reachable, lastError: status.lastError.operation, attempts: status.lastError.attempts }));
  } finally {
    Date.now = realDateNow;
  }

  console.log("\n=== 7. Contrato 503 retryable vs 404 notFound (fallo transitorio) ===");
  {
    const realDateNow = Date.now;
    // +60s: el estado del módulo (redisLastFailureAt) persiste entre secciones;
    // arrancar en el futuro garantiza que cualquier fallo previo quede en el
    // pasado y la aritmética del backoff sea autoconsistente.
    let fakeNow = realDateNow() + 60_000;
    Date.now = () => fakeNow;
    try {
      // Sala nueva (exitosa, queda en el store del mock)
      const resCreate = makeRes();
      await createHandler(reqPost({ username: "Ana" }, "/api/rooms/create"), resCreate);
      const { roomId, playerId } = resCreate.lastJson();

      // Fallo transitorio ÚNICO en el próximo get: state debe responder
      // 503 retryable (el 404 mentiría: la sala SÍ existe en Redis).
      mockInstance.failNext = 1;
      const resState1 = makeRes();
      await gameHandler(
        reqGet(`/api/game/state?roomId=${roomId}&playerId=${playerId}`, { roomId, playerId }),
        resState1
      );
      assert(resState1.lastStatus() === 503, `state degradado debe dar 503, obtuve ${resState1.lastStatus()}`);
      const body1 = resState1.lastJson();
      assert(body1.ok === false && body1.retryable === true, `503 debe ser retryable, obtuve ${JSON.stringify(body1)}`);
      assert(body1.notFound === undefined, "503 no debe marcar notFound");
      assert(mockInstance.store.has(`room:${roomId}`), "la sala sigue existiendo en Redis (el 404 mentería)");

      // Recuperación: pasado el backoff de 2s del PRIMER fallo, state vuelve a 200
      // sin necesidad de 15s (ventana de ceguera reducida).
      fakeNow += 2100;
      const resState2 = makeRes();
      await gameHandler(
        reqGet(`/api/game/state?roomId=${roomId}&playerId=${playerId}`, { roomId, playerId }),
        resState2
      );
      assert(resState2.lastStatus() === 200, `tras recovery state debe dar 200, obtuve ${resState2.lastStatus()}`);
      assert(resState2.lastJson().ok === true, "state recovered ok");
      console.log("fallo transitorio único: 503 retryable -> 200 a los ~2s (antes: 404 ciego 15s)");

      // 404 real SOLO con Redis sano: sala inexistente -> notFound:true explícito
      const resState3 = makeRes();
      await gameHandler(
        reqGet(`/api/game/state?roomId=NOPE99&playerId=p-x`, { roomId: "NOPE99", playerId: "p-x" }),
        resState3
      );
      assert(resState3.lastStatus() === 404, `sala inexistente con Redis sano debe dar 404, obtuve ${resState3.lastStatus()}`);
      const body3 = resState3.lastJson();
      assert(body3.notFound === true, "404 real debe incluir notFound:true explícito");
      assert(body3.retryable === undefined, "404 real no debe ser retryable");
      console.log("404 notFound:true solo con Redis sano (cliente distingue sin ambigüedad)");

      // join/start degradados -> 503 retryable; tras recovery funcionan
      const resCreate2 = makeRes();
      await createHandler(reqPost({ username: "Creo2" }, "/api/rooms/create"), resCreate2);
      const { roomId: roomId2, playerId: creator2 } = resCreate2.lastJson();

      mockInstance.failNext = 1;
      const resJoin = makeRes();
      await joinHandler(reqPost({ roomId: roomId2, username: "Beto" }, "/api/rooms/join"), resJoin);
      assert(resJoin.lastStatus() === 503 && resJoin.lastJson().retryable === true, `join degradado debe dar 503 retryable, obtuve ${resJoin.lastStatus()}`);

      // start durante el cooldown (sin consumir otro fallo): también 503
      const resStart = makeRes();
      await startHandler(reqPost({ roomId: roomId2, playerId: creator2 }, "/api/rooms/start"), resStart);
      assert(resStart.lastStatus() === 503 && resStart.lastJson().retryable === true, `start degradado debe dar 503 retryable, obtuve ${resStart.lastStatus()}`);

      fakeNow += 2100;
      const resJoin2 = makeRes();
      await joinHandler(reqPost({ roomId: roomId2, username: "Beto" }, "/api/rooms/join"), resJoin2);
      assert(resJoin2.lastStatus() === 200, `join tras recovery debe dar 200, obtuve ${resJoin2.lastStatus()}`);
      const resStart2 = makeRes();
      await startHandler(reqPost({ roomId: roomId2, playerId: creator2 }, "/api/rooms/start"), resStart2);
      assert(resStart2.lastStatus() === 200, `start tras recovery debe dar 200, obtuve ${resStart2.lastStatus()}`);
      console.log("join/start: 503 retryable degradados -> 200 tras recovery");
    } finally {
      Date.now = realDateNow;
    }
  }

  console.log("\n=== 8. Backoff adaptativo: 2s el primer fallo lógico, duplica con consecutivos ===");
  {
    const realDateNow = Date.now;
    // +120s (más que la sección 7): mismo motivo, aritmética autoconsistente.
    let fakeNow = realDateNow() + 120_000;
    Date.now = () => fakeNow;
    try {
      // Fallo lógico #1: los WRITE_MAX_ATTEMPTS intentos físicos fallan.
      // A pesar de los 4 fallos físicos, el contador escala de a UNO (el
      // backoff de lecturas no debe multiplicarse por los reintentos internos).
      mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
      await gs.setRoom("BACKOFF1", { roomId: "BACKOFF1" });
      assert(gs.isStorageDegraded() === true, "tras fallo lógico #1 debe estar degradado");

      // Pasan 2.1s -> disponible de nuevo (fallo único NO ciega 15s)
      fakeNow += 2100;
      assert(gs.isStorageDegraded() === false, "tras 2s del primer fallo, Redis debe reintentarse");

      // Fallo lógico #2 consecutivo -> backoff duplica a 4s
      mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
      await gs.setRoom("BACKOFF2", { roomId: "BACKOFF2" });
      assert(gs.isStorageDegraded() === true, "tras fallo lógico #2 consecutivo debe estar degradado");
      fakeNow += 2100;
      assert(gs.isStorageDegraded() === true, `a los 2.1s del fallo #2 el backoff (4s) sigue activo`);
      fakeNow += 2000;
      assert(gs.isStorageDegraded() === false, "pasados 4.1s del fallo #2, Redis debe reintentarse");

      // Éxito -> contador reiniciado; lastError conserva el diagnóstico
      await gs.setRoom("BACKOFF3", { roomId: "BACKOFF3" });
      const status = await gs.getStorageStatus();
      assert(status.reachable === true, "Redis alcanzable tras éxitos");
      assert(status.consecutiveFailures === 0, `contador de fallos consecutivos reiniciado, obtuve ${status.consecutiveFailures}`);
      assert(status.lastError && status.lastError.consecutiveFailures === 2, `lastError conserva el diagnóstico (2 fallos seguidos), obtuve ${JSON.stringify(status.lastError)}`);
      assert(status.lastError.attempts === gs.WRITE_MAX_ATTEMPTS, `lastError conserva los intentos físicos, obtuve ${status.lastError.attempts}`);
      assert(mockInstance.store.has("room:BACKOFF3"), "BACKOFF3 quedó en Redis");
      console.log("backoff adaptativo: 2s -> 4s (consecutivo) -> reset con éxito; lastError conserva fallos lógicos + intentos");
    } finally {
      Date.now = realDateNow;
    }
  }

  console.log("\n=== 9. Escritor fail-loud (handlers) + flujo CPU simulado + diagnóstico ===");
  {
    const realDateNow = Date.now;
    // +240s: aislado de las secciones anteriores (aritmética autoconsistente).
    let fakeNow = realDateNow() + 240_000;
    Date.now = () => fakeNow;
    try {
      assert(gs.rooms.size === 0, `la memoria debería empezar vacía, tiene ${gs.rooms.size}`);

      // 9a. Create con fallo transitorio de escritura ABSORBIDO por reintento:
      // 201 y la sala nace en Redis. El usuario nunca nota el fallo.
      mockInstance.failOp("set", 1);
      const resCreate = makeRes();
      await createHandler(reqPost({ username: "Ana" }, "/api/rooms/create"), resCreate);
      assert(resCreate.lastStatus() === 201, `create con fallo transitorio debería dar 201, obtuve ${resCreate.lastStatus()} (${JSON.stringify(resCreate.lastJson())})`);
      const { roomId, playerId } = resCreate.lastJson();
      assert(mockInstance.store.has(`room:${roomId}`), "la sala debería estar en Redis (el reintento funcionó)");
      assert(gs.rooms.size === 0, "nada debería ir a memoria");
      assert(gs.isStorageDegraded() === false, "un fallo absorbido no degrada");
      console.log("9a. create con fallo transitorio de escritura: 201, sala en Redis (reintento la absorbió)");

      // 9b. Escritor con fallo SOSTENIDO: create -> 503 retryable y NINGÚN
      // fantasma: la sala no existe en Redis ni en la memoria de este
      // contenedor. La API no miente con un 201.
      mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
      const resCreateFail = makeRes();
      await createHandler(reqPost({ username: "Fantasma" }, "/api/rooms/create"), resCreateFail);
      assert(resCreateFail.lastStatus() === 503, `escritor degradado debería dar 503, obtuve ${resCreateFail.lastStatus()}`);
      const bodyFail = resCreateFail.lastJson();
      assert(bodyFail.ok === false && bodyFail.retryable === true, `503 debería ser retryable, obtuve ${JSON.stringify(bodyFail)}`);
      assert(bodyFail.notFound === undefined, "503 no debe marcar notFound");
      assert(gs.rooms.size === 0, "la sala fallida NO debería quedar en memoria (sin sala fantasma)");
      console.log("9b. create con fallo sostenido de escritura: 503 retryable, sin fantasma en memoria");

      // 9b-bis. join con lectura sana y escritura caída: 503 y el jugador NO
      // queda agregado (la sala en Redis sigue con 1 jugador).
      fakeNow += 2100; // pasa el backoff de 2s del fallo anterior
      mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
      const resJoinFail = makeRes();
      await joinHandler(reqPost({ roomId, username: "Beto" }, "/api/rooms/join"), resJoinFail);
      assert(resJoinFail.lastStatus() === 503, `join con escritura caída debería dar 503, obtuve ${resJoinFail.lastStatus()}`);
      assert(resJoinFail.lastJson().retryable === true, "join 503 retryable");
      const storedAfterJoinFail = JSON.parse(mockInstance.store.get(`room:${roomId}`));
      assert(storedAfterJoinFail.players.length === 1, `join fallido NO debería agregar jugador, obtuve ${storedAfterJoinFail.players.length}`);
      console.log("9b-bis. join con escritura caída: 503 retryable, sala intacta en Redis (1 jugador)");

      // 9b-ter. start con escritura caída: 503 y la partida NO arranca.
      fakeNow += 2100;
      mockInstance.failOp("set", gs.WRITE_MAX_ATTEMPTS);
      const resStartFail = makeRes();
      await startHandler(reqPost({ roomId, playerId }, "/api/rooms/start"), resStartFail);
      assert(resStartFail.lastStatus() === 503, `start con escritura caída debería dar 503, obtuve ${resStartFail.lastStatus()}`);
      assert(resStartFail.lastJson().retryable === true, "start 503 retryable");
      const storedAfterStartFail = JSON.parse(mockInstance.store.get(`room:${roomId}`));
      assert(storedAfterStartFail.status === "waiting", `start fallido NO debería iniciar la partida, obtuve ${storedAfterStartFail.status}`);
      assert(gs.rooms.size === 0, "sigue sin fantasmas en memoria");
      console.log("9b-ter. start con escritura caída: 503 retryable, sala sigue 'waiting' en Redis");

      // 9c. Recuperación completa tras los fallos del escritor.
      fakeNow += 8100; // cubre el backoff máximo alcanzado (<=8s con cf<=3)
      const resJoin2 = makeRes();
      await joinHandler(reqPost({ roomId, username: "Beto" }, "/api/rooms/join"), resJoin2);
      assert(resJoin2.lastStatus() === 200, `join tras recuperación debería dar 200, obtuve ${resJoin2.lastStatus()}`);
      const resStart2 = makeRes();
      await startHandler(reqPost({ roomId, playerId }, "/api/rooms/start"), resStart2);
      assert(resStart2.lastStatus() === 200, `start tras recuperación debería dar 200, obtuve ${resStart2.lastStatus()}`);
      assert(resStart2.lastJson().status === "playing", "partida iniciada tras recuperación");
      console.log("9c. recuperación: join y start vuelven a 200 tras los fallos del escritor");

      // 9d. FLUJO CPU SIMULADO (lado servidor): create -> start con 1 jugador
      // -> state -> jugada del "CPU". Es el flujo que "Jugar vs CPU" usaría
      // si el cliente creara una sala real en el servidor (hoy NO lo hace:
      // el cliente genera un código local que el servidor nunca conocerá;
      // ver reporte a Ivory). El servidor soporta el flujo de punta a punta.
      // El reparto es aleatorio: con probabilidad no despreciable la mano de 7
      // cartas no tiene ninguna carta que matchee el descarte ni comodín
      // (estado legítimo: sin jugadas posibles). Para estable, se intenta
      // hasta en 6 salas hasta encontrar una con mano jugable (P(fallar las
      // 6) despreciable) — el create/start/state de CADA intento se valida.
      let cpu = null;
      let cpuState = null;
      let candidate = null;
      let top = null;
      for (let attempt = 1; attempt <= 6 && !candidate; attempt++) {
        const resCpu = makeRes();
        await createHandler(reqPost({ username: "CPU Player" }, "/api/rooms/create"), resCpu);
        assert(resCpu.lastStatus() === 201, `create del flujo CPU debería dar 201, obtuve ${resCpu.lastStatus()}`);
        const room = resCpu.lastJson();
        const resCpuStart = makeRes();
        await startHandler(reqPost({ roomId: room.roomId, playerId: room.playerId }, "/api/rooms/start"), resCpuStart);
        assert(resCpuStart.lastStatus() === 200, `start con 1 jugador (sala CPU) debería dar 200, obtuve ${resCpuStart.lastStatus()} (${JSON.stringify(resCpuStart.lastJson())})`);
        assert(resCpuStart.lastJson().status === "playing", "partida CPU iniciada");
        const resCpuState = makeRes();
        await gameHandler(
          reqGet(`/api/game/state?roomId=${room.roomId}&playerId=${room.playerId}`, { roomId: room.roomId, playerId: room.playerId }),
          resCpuState
        );
        assert(resCpuState.lastStatus() === 200, `state del flujo CPU debería dar 200, obtuve ${resCpuState.lastStatus()}`);
        const s = resCpuState.lastJson();
        assert(s.status === "playing" && Array.isArray(s.myHand) && s.myHand.length === 7, `state CPU debería tener 7 cartas, obtuve ${s.myHand && s.myHand.length}`);
        assert(s.gameState.currentPlayerId === room.playerId, "con 1 jugador el turno es del único jugador");
        cpu = room;
        cpuState = s;
        top = s.gameState.topCard;
        const matches = s.myHand.filter((c) => c.color !== "wild" && (c.color === top.color || c.value === top.value));
        candidate = matches.find((c) => /^[0-9]$/.test(c.value)) || matches[0] || s.myHand.find((c) => c.color === "wild");
      }
      assert(
        candidate,
        `en 6 intentos debería haber una sala con mano jugable (mano: ${cpuState.myHand.map((c) => c.color + c.value).join(",")}; descarte: ${top.color} ${top.value})`
      );
      console.log(`9d. flujo CPU simulado: sala con mano jugable encontrada (descarte: ${top.color} ${top.value}, jugada: ${candidate.color} ${candidate.value})`);
      const chosenColor = candidate.color === "wild" ? "red" : undefined;
      const resCpuPlay = makeRes();
      await gameHandler(reqPost({ roomId: cpu.roomId, playerId: cpu.playerId, cardId: candidate.id, chosenColor }, "/api/game/play"), resCpuPlay);
      assert(resCpuPlay.lastStatus() === 200, `jugada válida del CPU debería dar 200, obtuve ${resCpuPlay.lastStatus()} (${JSON.stringify(resCpuPlay.lastJson())})`);
      // El state posterior refleja la jugada (la escritura quedó persistente).
      const resCpuState2 = makeRes();
      await gameHandler(
        reqGet(`/api/game/state?roomId=${cpu.roomId}&playerId=${cpu.playerId}`, { roomId: cpu.roomId, playerId: cpu.playerId }),
        resCpuState2
      );
      assert(resCpuState2.lastStatus() === 200, "state posterior a la jugada debería dar 200");
      // Si la jugada dejó penalidad de robo y sigue el turno del jugador, el
      // draw es válido (200); si no, el servidor la rechaza correctamente.
      const s2 = resCpuState2.lastJson();
      if (s2.gameState.drawPenalty > 0 && s2.gameState.currentPlayerId === cpu.playerId) {
        const resCpuDraw = makeRes();
        await gameHandler(reqPost({ roomId: cpu.roomId, playerId: cpu.playerId }, "/api/game/draw"), resCpuDraw);
        assert(resCpuDraw.lastStatus() === 200, `draw con penalidad activa debería dar 200, obtuve ${resCpuDraw.lastStatus()} (${JSON.stringify(resCpuDraw.lastJson())})`);
        console.log("9d. flujo CPU simulado: create -> start(1p) -> state -> play -> state -> draw: TODO 200");
      } else {
        console.log("9d. flujo CPU simulado: create -> start(1p) -> state -> play -> state: TODO 200 (sin penalidad activa para draw)");
      }

      // 9e. Diagnóstico de intermitencias en health: muestra de latencia de la
      // última operación Redis y región del contenedor.
      const status = await gs.getStorageStatus();
      assert(status.reachable === true, "health: Redis alcanzable");
      assert(status.latency && typeof status.latency.ms === "number" && status.latency.ms >= 0, `health debería incluir muestra de latencia, obtuve ${JSON.stringify(status.latency)}`);
      assert(status.latency.ok === true, "la muestra de latencia debería ser de una operación exitosa");
      assert("region" in status, "health debería incluir la región del contenedor");
      assert(typeof status.probeMs === "number", `probeMs debería ser number, obtuve ${status.probeMs}`);
      assert(gs.rooms.size === 0, "ninguna fuga a memoria en todo el flujo");
      console.log("9e. health diagnóstico:", JSON.stringify({ reachable: status.reachable, latency: status.latency, region: status.region, probeMs: status.probeMs }));
    } finally {
      Date.now = realDateNow;
    }
  }

  console.log("\n=== CONCLUSIÓN ===");
  console.log("El flujo completo pasa con el mock ESTRICTO (auto-deserialización real).");
  console.log("La causa del 404 de producción era JSON.parse doble sobre el valor");
  console.log("ya deserializado por @upstash/redis. Corregido con parse tolerante");
  console.log("y cooldown en vez de latch permanente.");
  console.log("Además: fallo transitorio -> 503 retryable (no 404 que miente) y");
  console.log("backoff de 2s para el primer fallo (ventana de ceguera reducida).");
  console.log("Escrituras a prueba de fallos: reintentos internos 200/400/800ms y");
  console.log("fail-loud 503 si Redis sigue caído (sin salas fantasmas en memoria).");
  console.log("Flujo CPU simulado lado servidor: create -> start(1p) -> state -> play.");
}

main().catch((e) => {
  console.error("\nFALLO:", e.message);
  process.exit(1);
});
