// Prueba de flujo completo de la API UNO con payloads realistas.
// Simula los tres modos en que Vercel puede entregar el body:
//   A) req.body como objeto (runtime auto-parsea)
//   B) req.body como string crudo
//   C) req.body undefined, body disponible solo en el stream
// Ejecutar con: node test-api-flow.js

const { Readable } = require("stream");

// Helpers para crear req/res mock
function makeRes() {
  const calls = [];
  const res = {
    statusCode: null,
    status(code) { res.statusCode = code; calls.push({ type: "status", code }); return res; },
    json(body) { calls.push({ type: "json", body }); return res; },
    end() { calls.push({ type: "end" }); return res; },
  };
  res.calls = calls;
  res.lastJson = () => {
    const j = calls.filter((c) => c.type === "json").pop();
    return j ? j.body : null;
  };
  res.lastStatus = () => {
    const s = calls.filter((c) => c.type === "status").pop();
    return s ? s.code : null;
  };
  return res;
}

// Modo A: body ya parseado como objeto
function makeReqObj(body, method = "POST", url = "/api/test", query = {}) {
  return { method, url, query, body, on: undefined };
}

// Modo B: body como string
function makeReqString(bodyStr, method = "POST", url = "/api/test", query = {}) {
  return { method, url, query, body: bodyStr, on: undefined };
}

// Modo C: body solo en stream
function makeReqStream(bodyStr, method = "POST", url = "/api/test", query = {}) {
  const stream = new Readable({ read() {} });
  stream.push(bodyStr);
  stream.push(null);
  return { method, url, query, body: undefined, on: stream.on.bind(stream) };
}

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
  } catch (e) {
    console.log(`  FAIL: ${name} -> ${e.message}`);
    process.exitCode = 1;
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  // Limpiar cache de modulos para empezar con estado en memoria limpio
  for (const key of Object.keys(require.cache)) {
    if (key.includes("uno-game-plan")) delete require.cache[key];
  }

  const createHandler = require("./api/rooms/create.js");
  const joinHandler = require("./api/rooms/join.js");
  const startHandler = require("./api/rooms/start.js");
  const gameHandler = require("./api/game.js");
  const authHandler = require("./api/auth.js");

  console.log("=== Test 1: create sala con body como OBJETO (auto-parse Vercel) ===");
  await runTest("create con req.body objeto", async () => {
    const res = makeRes();
    const req = makeReqObj({ username: "Ana" });
    await createHandler(req, res);
    assert(res.lastStatus() === 201, `esperaba 201, obtuve ${res.lastStatus()}`);
    const data = res.lastJson();
    assert(data.ok === true, "ok debe ser true");
    assert(typeof data.roomId === "string" && data.roomId.length === 6, "roomId debe ser string de 6 chars");
    assert(typeof data.playerId === "string", "playerId debe ser string");
    assert(data.username === "Ana", "username debe ser Ana");
  });

  console.log("=== Test 2: create sala con body como STRING ===");
  await runTest("create con req.body string", async () => {
    const res = makeRes();
    const req = makeReqString(JSON.stringify({ username: "Bruno" }));
    await createHandler(req, res);
    assert(res.lastStatus() === 201, `esperaba 201, obtuve ${res.lastStatus()}`);
    assert(res.lastJson().ok === true, "ok debe ser true");
  });

  console.log("=== Test 3: create sala con body solo en STREAM ===");
  await runTest("create con body en stream", async () => {
    const res = makeRes();
    const req = makeReqStream(JSON.stringify({ username: "Carla" }));
    await createHandler(req, res);
    assert(res.lastStatus() === 201, `esperaba 201, obtuve ${res.lastStatus()}`);
    assert(res.lastJson().ok === true, "ok debe ser true");
  });

  console.log("=== Test 4: create sala SIN username -> autogenera (201) ===");
  await runTest("create sin username autogenera", async () => {
    const res = makeRes();
    const req = makeReqObj({});
    await createHandler(req, res);
    assert(res.lastStatus() === 201, `esperaba 201, obtuve ${res.lastStatus()}`);
    const data = res.lastJson();
    assert(data.ok === true, "ok debe ser true");
    assert(typeof data.username === "string" && data.username.startsWith("Jugador-"), `username debe autogenerarse con prefijo 'Jugador-', obtuve '${data.username}'`);
  });

  console.log("=== Test 4b: join SIN username -> autogenera (200) ===");
  await runTest("join sin username autogenera", async () => {
    // Crear una sala primero
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId } = resCreate.lastJson();
    // Unirse sin username
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId }), resJoin);
    assert(resJoin.lastStatus() === 200, `esperaba 200, obtuve ${resJoin.lastStatus()}`);
    const data = resJoin.lastJson();
    assert(data.ok === true, "ok debe ser true");
    assert(typeof data.username === "string" && data.username.startsWith("Jugador-"), `username debe autogenerarse, obtuve '${data.username}'`);
  });

  console.log("=== Test 4c: GET /api/game/health -> reporta estado del storage ===");
  await runTest("health endpoint", async () => {
    const res = makeRes();
    const req = makeReqObj(null, "GET", "/api/game/health");
    await gameHandler(req, res);
    assert(res.lastStatus() === 200, `esperaba 200, obtuve ${res.lastStatus()}`);
    const data = res.lastJson();
    assert(data.ok === true, "ok debe ser true");
    assert(data.storage && typeof data.storage.configured === "boolean", "storage.configured debe ser boolean");
    assert(typeof data.storage.usingFallback === "boolean", "storage.usingFallback debe ser boolean");
  });

  console.log("=== Test 5: flujo completo crear -> unirse -> iniciar -> state -> play ===");
  await runTest("flujo completo", async () => {
    // 1. Crear sala (modo objeto)
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Dueño" }), resCreate);
    assert(resCreate.lastStatus() === 201, "crear sala debe dar 201");
    const { roomId, playerId: creatorId } = resCreate.lastJson();

    // 2. Unirse (modo string)
    const resJoin = makeRes();
    await joinHandler(makeReqString(JSON.stringify({ roomId, username: "Invitado" })), resJoin);
    assert(resJoin.lastStatus() === 200, `unirse debe dar 200, obtuve ${resJoin.lastStatus()}`);
    const joined = resJoin.lastJson();
    assert(joined.ok === true, "unirse ok debe ser true");
    const guestId = joined.playerId;
    assert(joined.players.length === 2, "debe haber 2 jugadores");

    // 3. Iniciar partida (modo stream)
    const resStart = makeRes();
    await startHandler(makeReqStream(JSON.stringify({ roomId, playerId: creatorId })), resStart);
    assert(resStart.lastStatus() === 200, `iniciar debe dar 200, obtuve ${resStart.lastStatus()}`);
    const started = resStart.lastJson();
    assert(started.ok === true, "iniciar ok debe ser true");
    assert(started.status === "playing", "status debe ser playing");
    assert(started.gameState, "debe haber gameState");
    assert(started.gameState.topCard, "debe haber topCard");

    // 4. GET state (modo query)
    const resState = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState);
    assert(resState.lastStatus() === 200, `state debe dar 200, obtuve ${resState.lastStatus()}`);
    const state = resState.lastJson();
    assert(state.ok === true, "state ok debe ser true");
    assert(state.players.length === 2, "state debe tener 2 jugadores");
    assert(Array.isArray(state.myHand) && state.myHand.length === 7, "mi mano debe tener 7 cartas");

    // 5. POST play con la primera carta jugable del dueño
    const hand = state.myHand;
    const topCard = state.gameState.topCard;
    // Buscar una carta jugable (mismo color o mismo valor o wild)
    let playableCard = null;
    for (const c of hand) {
      if (c.color === "wild" || c.color === topCard.color || c.value === topCard.value) {
        playableCard = c;
        break;
      }
    }
    if (!playableCard) {
      // Si no hay jugable, tomar wild si existe, o saltar
      playableCard = hand.find((c) => c.color === "wild");
    }
    if (playableCard) {
      const chosenColor = playableCard.color === "wild" ? "red" : undefined;
      const resPlay = makeRes();
      await gameHandler(makeReqObj({ roomId, playerId: creatorId, cardId: playableCard.id, chosenColor }, "POST", "/api/game/play"), resPlay);
      // Puede ser 200 (jugada) o 400 (no es tu turno si el orden cambio, o carta no jugable)
      const playStatus = resPlay.lastStatus();
      assert(playStatus === 200 || playStatus === 400 || playStatus === 403, `play debe dar 200/400/403, obtuve ${playStatus}`);
      if (playStatus === 200) {
        const playData = resPlay.lastJson();
        assert(playData.ok === true, "play ok debe ser true");
      }
    } else {
      console.log("    (skip play: no hay carta jugable en la mano de prueba)");
    }
  });

  console.log("=== Test 6: auth validate ===");
  await runTest("auth validate username valido", async () => {
    const res = makeRes();
    // auth.js usa parseBody que lee del stream; simulamos con stream
    const req = makeReqStream(JSON.stringify({ username: "Jugador1" }), "POST", "/api/auth/validate");
    await authHandler(req, res);
    assert(res.lastStatus() === 200, `validate debe dar 200, obtuve ${res.lastStatus()}`);
    assert(res.lastJson().ok === true, "validate ok debe ser true");
  });

  console.log("=== Test 7: auth validate username invalido -> 400 ===");
  await runTest("auth validate username con caracteres invalidos", async () => {
    const res = makeRes();
    const req = makeReqStream(JSON.stringify({ username: "Bad@Name!" }), "POST", "/api/auth/validate");
    await authHandler(req, res);
    assert(res.lastStatus() === 400, `validate invalido debe dar 400, obtuve ${res.lastStatus()}`);
  });

  console.log("\n=== Resumen ===");
  if (process.exitCode) {
    console.log("HAY FALLOS");
  } else {
    console.log("TODOS LOS TESTS PASARON");
  }
}

main().catch((e) => {
  console.error("Error fatal:", e);
  process.exit(1);
});
