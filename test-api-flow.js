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

  // ============================================================
  // Test 8: JOIN IDEMPOTENTE (reentrada por playerId/clientId)
  // ============================================================
  const gs = require("./shared/game-state.js");

  console.log("=== Test 8: join idempotente ===");
  await runTest("join con playerId existente (waiting) -> 200 resumed, sin duplicar", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();

    const resJoin1 = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto", clientId: "dev-beto-001" }), resJoin1);
    assert(resJoin1.lastStatus() === 200, `join1 debe dar 200, obtuve ${resJoin1.lastStatus()}`);
    const guestId = resJoin1.lastJson().playerId;
    assert(resJoin1.lastJson().resumed === false, "join1 debe ser nuevo (resumed false)");

    // Doble disparo CON clientId: debe encontrar al jugador existente
    const resJoin2 = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto", clientId: "dev-beto-001" }), resJoin2);
    assert(resJoin2.lastStatus() === 200, `join2 (mismo clientId) debe dar 200, obtuve ${resJoin2.lastStatus()} (${JSON.stringify(resJoin2.lastJson())})`);
    const data2 = resJoin2.lastJson();
    assert(data2.ok === true && data2.resumed === true, "join2 debe ser resumed");
    assert(data2.playerId === guestId, "join2 debe devolver el MISMO playerId");
    const room = await gs.getRoom(roomId);
    assert(room.players.length === 2, `la sala debe seguir con 2 jugadores, tiene ${room.players.length}`);

    // Doble disparo CON playerId: idempotente también
    const resJoin3 = makeRes();
    await joinHandler(makeReqObj({ roomId, playerId: guestId }), resJoin3);
    assert(resJoin3.lastStatus() === 200, `join3 (mismo playerId) debe dar 200, obtuve ${resJoin3.lastStatus()}`);
    assert(resJoin3.lastJson().resumed === true, "join3 debe ser resumed");
    const room2 = await gs.getRoom(roomId);
    assert(room2.players.length === 2, "la sala debe seguir con 2 jugadores");
  });

  await runTest("join con playerId/clientId inválidos -> 400", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId } = resCreate.lastJson();
    const resBad = makeRes();
    await joinHandler(makeReqObj({ roomId, playerId: "x" }), resBad); // muy corto
    assert(resBad.lastStatus() === 400, `playerId corto debe dar 400, obtuve ${resBad.lastStatus()}`);
    const resBad2 = makeRes();
    await joinHandler(makeReqObj({ roomId, clientId: "no valido " }), resBad2); // espacio
    assert(resBad2.lastStatus() === 400, `clientId inválido debe dar 400, obtuve ${resBad2.lastStatus()}`);
  });

  await runTest("sala llena: nuevo -> 400 'La sala está llena'; existente -> 200 resumed", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    // Llenar hasta MAX_PLAYERS (4)
    const ids = [creatorId];
    for (let i = 0; i < 3; i++) {
      const rj = makeRes();
      await joinHandler(makeReqObj({ roomId, username: `Guest${i}` }), rj);
      assert(rj.lastStatus() === 200, `join ${i} debe dar 200, obtuve ${rj.lastStatus()}`);
      ids.push(rj.lastJson().playerId);
    }
    // Nuevo join con sala llena -> 400 con tilde
    const resFull = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Otro" }), resFull);
    assert(resFull.lastStatus() === 400, `sala llena debe dar 400, obtuve ${resFull.lastStatus()}`);
    assert(resFull.lastJson().error === "La sala está llena", `mensaje con tilde, obtuve '${resFull.lastJson().error}'`);
    // Reentrada de jugador fantasma (mismo playerId) -> 200 resumed aun con sala llena
    const resGhost = makeRes();
    await joinHandler(makeReqObj({ roomId, playerId: ids[1] }), resGhost);
    assert(resGhost.lastStatus() === 200, `reentrada con sala llena debe dar 200, obtuve ${resGhost.lastStatus()}`);
    assert(resGhost.lastJson().resumed === true, "reentrada debe ser resumed");
  });

  console.log("=== Test 9: reentrada a partida playing (resume) ===");
  await runTest("join con playerId existente en sala playing -> 200 resumed", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto" }), resJoin);
    const guestId = resJoin.lastJson().playerId;
    const resStart = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart);
    assert(resStart.lastStatus() === 200, `start debe dar 200, obtuve ${resStart.lastStatus()}`);

    // Join de jugador EXISTENTE con la sala playing -> reentrada (resume)
    const resRejoin = makeRes();
    await joinHandler(makeReqObj({ roomId, playerId: guestId }), resRejoin);
    assert(resRejoin.lastStatus() === 200, `reentrada en playing debe dar 200, obtuve ${resRejoin.lastStatus()} (${JSON.stringify(resRejoin.lastJson())})`);
    const data = resRejoin.lastJson();
    assert(data.resumed === true && data.status === "playing", "reentrada debe ser resumed con status playing");
    // Seguridad: la reentrada en sala playing NO debe filtrar manos ajenas.
    // Misma proyección segura que state/poll (shared/safe-projections): ni el
    // campo hand (ni siquiera vacío), solo handSize; y myHand con la mano
    // PROPIA del reentrante (legítimo: es su información).
    for (const p of data.players) {
      assert(!("hand" in p), `la mano de ${p.username} no debe venir en la respuesta`);
      assert(typeof p.handSize === "number", "debe incluir handSize");
    }
    assert(Array.isArray(data.myHand) && data.myHand.length === 7, `resume debe incluir myHand propio con 7 cartas, obtuve ${data.myHand && data.myHand.length}`);

    // Join NUEVO con la sala playing -> 400
    const resNew = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Tercero" }), resNew);
    assert(resNew.lastStatus() === 400, `join nuevo en playing debe dar 400, obtuve ${resNew.lastStatus()}`);
    assert(resNew.lastJson().error === "La partida ya está en curso", `mensaje correcto, obtuve '${resNew.lastJson().error}'`);
  });

  await runTest("state de sala playing con playerId válido -> 200 con myHand (resume)", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());
    const resState = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState);
    assert(resState.lastStatus() === 200, `state debe dar 200, obtuve ${resState.lastStatus()}`);
    const st = resState.lastJson();
    assert(st.status === "playing", "status playing");
    assert(Array.isArray(st.myHand) && st.myHand.length === 7, "myHand con 7 cartas (resume completo)");
    assert(st.gameState && st.gameState.topCard, "gameState con topCard");
    assert(st.stale === false, "partida recién iniciada no debe estar stale");
    assert(typeof st.lastActivityAt === "number", "state debe incluir lastActivityAt");
  });

  console.log("=== Test 10: sala muerta (partida atascada) ===");
  await runTest("start en playing NO stale -> 400; en stale (creador) -> 200 reinicia", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    await joinHandler(makeReqObj({ roomId, username: "Beto" }), makeRes());
    const resStart1 = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart1);
    assert(resStart1.lastStatus() === 200, "start inicial debe dar 200");

    // Playing reciente -> no se puede reiniciar
    const resStart2 = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart2);
    assert(resStart2.lastStatus() === 400, `start en playing fresco debe dar 400, obtuve ${resStart2.lastStatus()}`);
    assert(resStart2.lastJson().error === "La partida ya está en curso", "mensaje correcto");

    // Envejecer la sala manualmente (sin actividad por más de STALE_PLAYING_MS)
    const room = await gs.getRoom(roomId);
    room.lastActivityAt = Date.now() - (gs.STALE_PLAYING_MS + 60_000);
    await gs.setRoom(roomId, room);

    // No-creador en sala stale -> 403 (el chequeo de creador va primero)
    const players = (await gs.getRoom(roomId)).players;
    const guestId = players.find((p) => p.username === "Beto").playerId;
    const resStart3 = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: guestId }), resStart3);
    assert(resStart3.lastStatus() === 403, `no-creador debe dar 403, obtuve ${resStart3.lastStatus()}`);

    // Creador en sala stale -> reinicia
    const resStart4 = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart4);
    assert(resStart4.lastStatus() === 200, `creador en sala stale debe poder reiniciar (200), obtuve ${resStart4.lastStatus()} (${JSON.stringify(resStart4.lastJson())})`);
    const data4 = resStart4.lastJson();
    assert(data4.restarted === true, "debe marcarse restarted");
    assert(data4.status === "playing" && data4.gameState.topCard, "partida reiniciada con nuevo gameState");
    const roomAfter = await gs.getRoom(roomId);
    const types = roomAfter.events.map((e) => e.type);
    assert(types.includes("gameRestarted"), `debe existir evento gameRestarted, eventos: ${types.join(",")}`);
    assert(Date.now() - roomAfter.lastActivityAt < 5000, "lastActivityAt debe quedar fresco tras reiniciar");

    // Tras reiniciar (fresca) -> ya no se puede reiniciar de nuevo
    const resStart5 = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart5);
    assert(resStart5.lastStatus() === 400, `tras reiniciar debe volver a bloquear (400), obtuve ${resStart5.lastStatus()}`);
  });

  await runTest("join nuevo en sala stale playing -> 400 con mensaje de reinicio", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());
    const room = await gs.getRoom(roomId);
    room.lastActivityAt = Date.now() - (gs.STALE_PLAYING_MS + 60_000);
    await gs.setRoom(roomId, room);
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Tarde" }), resJoin);
    assert(resJoin.lastStatus() === 400, `join nuevo en sala stale debe dar 400, obtuve ${resJoin.lastStatus()}`);
    assert(
      resJoin.lastJson().error === "La partida quedó sin actividad; el creador puede reiniciarla",
      `mensaje de sala muerta, obtuve '${resJoin.lastJson().error}'`
    );
  });

  await runTest("mutaciones del juego sellan lastActivityAt", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    await joinHandler(makeReqObj({ roomId, username: "Beto" }), makeRes());
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());
    // Envejecer la actividad y verificar que la mutación la refresca a "ahora"
    // (determinístico: no depende de que pasen ms entre operaciones).
    const staleRoom = await gs.getRoom(roomId);
    staleRoom.lastActivityAt = Date.now() - 60_000;
    await gs.setRoom(roomId, staleRoom);
    const resTurn = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/turn"), resTurn);
    assert(resTurn.lastStatus() === 200, `turn debe dar 200, obtuve ${resTurn.lastStatus()}`);
    const after = (await gs.getRoom(roomId)).lastActivityAt;
    assert(Date.now() - after < 5000, `lastActivityAt debe quedar fresco tras la mutación (delta ${Date.now() - after}ms)`);
  });

  console.log("=== Test 11: poll saneado (alcanzable + seguridad) ===");
  await runTest("poll: 200 (antes 405), sin manos ajenas ni carta robada", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto" }), resJoin);
    const guestId = resJoin.lastJson().playerId;
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());

    // Activar penalidad de robo (regla del juego: solo se roba con drawPenalty > 0)
    const roomPre = await gs.getRoom(roomId);
    roomPre.gameState.drawPenalty = 1;
    await gs.setRoom(roomId, roomPre);

    // A (jugador corriente) roba: la respuesta SÍ lleva la carta (es suya)
    const resDraw = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw);
    assert(resDraw.lastStatus() === 200, `draw debe dar 200, obtuve ${resDraw.lastStatus()} (${JSON.stringify(resDraw.lastJson())})`);
    const drawnCard = resDraw.lastJson().drawnCard;
    assert(drawnCard && drawnCard.id, "draw debe devolver la carta robada al que roba");

    // B (no robó) hace poll: NO debe ver la carta robada ni la mano de A
    const resPollB = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=${roomId}&playerId=${guestId}&lastEventId=0`, { roomId, playerId: guestId, lastEventId: "0" }), resPollB);
    assert(resPollB.lastStatus() === 200, `poll debe dar 200 (antes devolvía 405), obtuve ${resPollB.lastStatus()}`);
    const pollB = resPollB.lastJson();

    // Jugadores seguros: handSize sí, hand no
    assert(Array.isArray(pollB.players) && pollB.players.length === 2, "poll debe traer 2 jugadores");
    for (const p of pollB.players) {
      assert(p.hand === undefined, `players no debe incluir la mano de ${p.username}`);
      assert(typeof p.handSize === "number", "players debe incluir handSize");
    }

    // gameState seguro: sin manos ni mazo restante
    assert(pollB.gameState && typeof pollB.gameState.deckSize === "number", "gameState debe incluir deckSize");
    assert(!("players" in pollB.gameState), "gameState no debe incluir 'players' (manos de todos)");
    assert(!("deck" in pollB.gameState), "gameState no debe incluir 'deck' (mazo restante)");

    // Evento cardDrawn redactado: se sabe QUE robó, no QUÉ robó
    const drawEvent = pollB.events.find((e) => e.type === "cardDrawn");
    assert(drawEvent, "debe existir el evento cardDrawn");
    assert(drawEvent.payload.drawnCard === null, "cardDrawn no debe revelar la carta robada");

    // Fuga total: ningún id de carta de A (incluida la robada) en la respuesta de B.
    // Los ids son c0..c107: se comparan entre comillas para evitar falsos
    // parciales ("c1" es substring de "c10").
    const pollBStr = JSON.stringify(pollB);
    const roomRaw = await gs.getRoom(roomId);
    const aHand = roomRaw.players.find((p) => p.playerId === creatorId).hand;
    assert(aHand.length === 8, `la mano de A debe tener 8 cartas tras robar, tiene ${aHand.length}`);
    for (const c of aHand) {
      assert(!pollBStr.includes(`"${c.id}"`), `fuga: la carta ${c.id} de A aparece en la respuesta de B`);
    }

    // myHand de B: su propia mano (7 cartas, intacta)
    assert(Array.isArray(pollB.myHand) && pollB.myHand.length === 7, "myHand de B debe ser su propia mano (7 cartas)");

    // A hace poll: su myHand SÍ incluye la carta robada (es legítimo, es suya)
    const resPollA = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=${roomId}&playerId=${creatorId}&lastEventId=0`, { roomId, playerId: creatorId, lastEventId: "0" }), resPollA);
    const pollA = resPollA.lastJson();
    assert(resPollA.lastStatus() === 200, "poll de A debe dar 200");
    assert(pollA.myHand.some((c) => c.id === drawnCard.id), "myHand de A debe incluir la carta que robó");
    assert(pollA.lastEventId >= 1, "lastEventId debe avanzarse");
  });

  await runTest("poll: validaciones 400/403/404", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Anfitrion" }), resCreate);
    const { roomId } = resCreate.lastJson();
    const r1 = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=${roomId}`, { roomId }), r1);
    assert(r1.lastStatus() === 400, `sin playerId debe dar 400, obtuve ${r1.lastStatus()}`);
    const r2 = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=${roomId}&playerId=p-inexistente&lastEventId=0`, { roomId, playerId: "p-inexistente", lastEventId: "0" }), r2);
    assert(r2.lastStatus() === 403, `no-miembro debe dar 403, obtuve ${r2.lastStatus()}`);
    const r3 = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=ZZZZZZ&playerId=p-x&lastEventId=0`, { roomId: "ZZZZZZ", playerId: "p-x", lastEventId: "0" }), r3);
    assert(r3.lastStatus() === 404, `sala inexistente debe dar 404, obtuve ${r3.lastStatus()}`);
    // En modo memoria pura (sin Redis configurado) NO hay degradación: el 404
    // es real y lleva notFound:true explícito (nunca 503 retryable).
    assert(r3.lastJson().notFound === true, "404 real debe incluir notFound:true");
    assert(r3.lastJson().retryable === undefined, "404 real no debe ser retryable");
  });

  console.log("=== Test 12: start/join sin fugas (proyección segura compartida) ===");
  await runTest("start: 200 con gameState/players sanos + myHand propio (sin manos ajenas ni deck)", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Ana" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto" }), resJoin);

    // join nuevo: players sanos (sin campo hand) + myHand propio (vacío en waiting).
    assert(resJoin.lastStatus() === 200, `join debe dar 200, obtuve ${resJoin.lastStatus()}`);
    const joinData = resJoin.lastJson();
    for (const p of joinData.players) {
      assert(!("hand" in p), `join: players no debe traer el campo hand (${p.username})`);
      assert(typeof p.handSize === "number", "join: players debe traer handSize");
    }
    assert(Array.isArray(joinData.myHand) && joinData.myHand.length === 0, "join: myHand del recién llegado debe ser [] en waiting");

    const resStart = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resStart);
    assert(resStart.lastStatus() === 200, `start debe dar 200, obtuve ${resStart.lastStatus()}`);
    const body = resStart.lastJson();

    // gameState seguro: sin manos de todos ni mazo restante.
    assert(body.gameState && body.gameState.topCard, "gameState con topCard");
    assert(!("players" in body.gameState), "gameState NO debe traer 'players' (manos de todos)");
    assert(!("deck" in body.gameState), "gameState NO debe traer 'deck' (mazo restante)");
    assert(typeof body.gameState.deckSize === "number", "gameState debe traer deckSize público");

    // players seguros: handSize 7 para ambos, sin hand.
    assert(Array.isArray(body.players) && body.players.length === 2, "start debe traer 2 jugadores");
    for (const p of body.players) {
      assert(!("hand" in p), `start: players NO debe traer hand (${p.username})`);
      assert(p.handSize === 7, `handSize debe ser 7 (${p.username}), obtuve ${p.handSize}`);
    }

    // myHand: la mano PROPIA del creador (7 cartas, legítimo).
    assert(Array.isArray(body.myHand) && body.myHand.length === 7, `myHand del creador con 7 cartas, obtuve ${body.myHand && body.myHand.length}`);

    // Fuga real: ningún id de carta de Beto en la respuesta de start (ids
    // entre comillas: "c1" es substring de "c10"). Las de Ana SÍ están en
    // myHand (es su información).
    const raw = JSON.stringify(body);
    const roomRaw = await gs.getRoom(roomId);
    const betoHand = roomRaw.players.find((p) => p.username === "Beto").hand;
    const anaHand = roomRaw.players.find((p) => p.playerId === creatorId).hand;
    assert(betoHand.length === 7 && anaHand.length === 7, "ambas manos con 7 cartas al iniciar");
    for (const c of betoHand) {
      assert(!raw.includes(`"${c.id}"`), `fuga: la carta ${c.id} de Beto aparece en la respuesta de start`);
    }
    for (const c of anaHand) {
      assert(raw.includes(`"${c.id}"`), `la carta ${c.id} de Ana debe aparecer en myHand (es suya)`);
    }
  });

  await runTest("start de reinicio (sala muerta): respuesta también saneada", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Zeta" }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());
    // Envejecer la sala a "sala muerta" y reiniciar como creador.
    const room = await gs.getRoom(roomId);
    room.lastActivityAt = Date.now() - (gs.STALE_PLAYING_MS + 60_000);
    room.createdAt = room.lastActivityAt;
    await gs.setRoom(roomId, room);
    const resRestart = makeRes();
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), resRestart);
    assert(resRestart.lastStatus() === 200, `reinicio debe dar 200, obtuve ${resRestart.lastStatus()}`);
    const body = resRestart.lastJson();
    assert(body.restarted === true, "debe marcarse restarted");
    assert(!("players" in (body.gameState || {})) && !("deck" in (body.gameState || {})), "reinicio también debe traer gameState saneado");
    for (const p of body.players) {
      assert(!("hand" in p), "reinicio: players sin hand");
    }
    assert(Array.isArray(body.myHand) && body.myHand.length === 7, "reinicio: myHand propio con 7 cartas");
  });

  console.log("=== Test 13: create con clientId -> el creador puede reentrar sin falso 'nombre en uso' ===");
  await runTest("create guarda clientId: reentrada del creador por clientId -> 200 resumed (sin 400)", async () => {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Ana", clientId: "device-ana" }), resCreate);
    assert(resCreate.lastStatus() === 201, `create debe dar 201, obtuve ${resCreate.lastStatus()}`);
    const { roomId, playerId } = resCreate.lastJson();

    // El creador re-entra con su MISMO nombre y clientId, sin playerId (así
    // llama el Lobby del cliente hoy). Debe reconocerlo por clientId: 200
    // resumed, no 400 "Ese nombre de usuario ya está en la sala" contra sí
    // misma. Este era el falso positivo reportado por el usuario.
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Ana", clientId: "device-ana" }), resJoin);
    assert(resJoin.lastStatus() === 200, `reentrada del creador por clientId debe dar 200, obtuve ${resJoin.lastStatus()} (${JSON.stringify(resJoin.lastJson())})`);
    const body = resJoin.lastJson();
    assert(body.resumed === true, "debe marcarse resumed");
    assert(body.playerId === playerId, "debe devolver el playerId del creador");

    // Colisión REAL entre dispositivos distintos con el mismo nombre: debe
    // seguir dando 400 (no se relaja la detección genuina).
    const resOtro = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Ana", clientId: "otro-dispositivo" }), resOtro);
    assert(resOtro.lastStatus() === 400, `colisión real de nombre debe dar 400, obtuve ${resOtro.lastStatus()}`);
    assert(resOtro.lastJson().error === "Ese nombre de usuario ya está en la sala", "mensaje de colisión real intacto");

    // Reentrada por playerId (el cliente ya lo soporta y el Lobby debería
    // enviarlo): 200 resumed, sin duplicar jugador.
    const resByPid = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Ana", playerId }), resByPid);
    assert(resByPid.lastStatus() === 200 && resByPid.lastJson().resumed === true, "reentrada por playerId debe dar 200 resumed");
    const room = await gs.getRoom(roomId);
    assert(room.players.length === 1, `el creador no debe duplicarse, hay ${room.players.length} jugadores`);
  });

  await runTest("create sin clientId: comportamiento previo intacto (colisión con el propio nombre = 400) + clientId inválido = 400", async () => {
    // Sin clientId, el join del creador (mismo nombre, sin playerId) no tiene
    // con qué reconocerse: sigue dando 400. Este test documenta el contrato
    // actual: el fix definitivo lo pone el cliente (enviar playerId en join y
    // clientId en create); el servidor solo habilita la idempotencia.
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: "Beto" }), resCreate);
    const { roomId } = resCreate.lastJson();
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: "Beto", clientId: "device-beto" }), resJoin);
    assert(resJoin.lastStatus() === 400, "sin clientId en create, el re-join por nombre debe seguir dando 400 (contrato documentado)");
    assert(resJoin.lastJson().error === "Ese nombre de usuario ya está en la sala", "mensaje intacto");

    // clientId inválido en create -> 400 (misma validación que join).
    const resBad = makeRes();
    await createHandler(makeReqObj({ username: "Ana", clientId: "x y z!" }), resBad);
    assert(resBad.lastStatus() === 400, `clientId inválido debe dar 400, obtuve ${resBad.lastStatus()}`);
    assert(resBad.lastJson().error === "clientId inválido", "mensaje de clientId inválido");
  });

  // Helper: partida de 2 jugadores ya iniciada (turno del creador salvo cambio).
  async function setupPlayingGame(nameA, nameB) {
    const resCreate = makeRes();
    await createHandler(makeReqObj({ username: nameA }), resCreate);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    const resJoin = makeRes();
    await joinHandler(makeReqObj({ roomId, username: nameB }), resJoin);
    const guestId = resJoin.lastJson().playerId;
    await startHandler(makeReqObj({ roomId, playerId: creatorId }), makeRes());
    return { roomId, creatorId, guestId };
  }

  const COLORS4 = ["red", "yellow", "green", "blue"];

  console.log("=== Test 14: robo clásico (libre solo sin jugada legal; +2/+4 forzoso) ===");
  await runTest("draw libre: sin jugada legal -> 200 con carta; segundo robo en el turno -> 400", async () => {
    const { roomId, creatorId } = await setupPlayingGame("Ana14", "Beto14");
    const room = await gs.getRoom(roomId);
    const top = room.gameState.topCard;
    // Mano SIN jugada legal: colores distintos al de la superior y valores
    // distintos, sin comodines (un comodín siempre sería jugable).
    const otherColor = COLORS4.find((c) => c !== top.color);
    const otherColor2 = COLORS4.find((c) => c !== top.color && c !== otherColor);
    const v1 = top.value === "9" ? "8" : "9";
    const v2 = top.value === "7" ? "6" : "7";
    room.players = room.players.map((p) =>
      p.playerId === creatorId
        ? {
            ...p,
            hand: [
              { id: "t14a1", color: otherColor, value: v1, ownerId: creatorId },
              { id: "t14a2", color: otherColor2, value: v2, ownerId: creatorId },
            ],
          }
        : p
    );
    room.gameState.drawPenalty = 0;
    room.gameState.drewThisTurn = false;
    room.gameState.currentPlayerId = creatorId;
    await gs.setRoom(roomId, room);

    const deckBefore = room.gameState.deck.length;
    const resDraw = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw);
    assert(resDraw.lastStatus() === 200, `sin jugada legal el robo debe dar 200, obtuve ${resDraw.lastStatus()} (${JSON.stringify(resDraw.lastJson())})`);
    const body = resDraw.lastJson();
    assert(body.drawnCard && body.drawnCard.id, "debe devolver la carta robada");
    const roomAfter = await gs.getRoom(roomId);
    const handAfter = roomAfter.players.find((p) => p.playerId === creatorId).hand;
    assert(handAfter.length === 3, `la mano debe crecer a 3, tiene ${handAfter.length}`);
    assert(roomAfter.gameState.deck.length === deckBefore - 1, "el mazo debe decrementar en 1");
    assert(roomAfter.gameState.drewThisTurn === true, "debe marcarse drewThisTurn");

    // Segundo robo en el mismo turno: rechazado (aunque la carta robada
    // hubiera salido jugable, el turno ya se consumió).
    const resDraw2 = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw2);
    assert(resDraw2.lastStatus() === 400, `segundo robo en el mismo turno debe dar 400, obtuve ${resDraw2.lastStatus()}`);
  });

  await runTest("draw libre: con jugada legal -> 400; comodín en mano también bloquea (siempre hay jugada)", async () => {
    const { roomId, creatorId } = await setupPlayingGame("Ana14b", "Beto14b");
    const room = await gs.getRoom(roomId);
    const top = room.gameState.topCard;
    // Jugable: mismo color que la carta superior.
    const playable = { id: "t14b1", color: top.color, value: top.value === "9" ? "8" : "9", ownerId: creatorId };
    room.players = room.players.map((p) => (p.playerId === creatorId ? { ...p, hand: [playable] } : p));
    room.gameState.drawPenalty = 0;
    room.gameState.drewThisTurn = false;
    room.gameState.currentPlayerId = creatorId;
    await gs.setRoom(roomId, room);

    const resDraw = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw);
    assert(resDraw.lastStatus() === 400, `con jugada legal el robo debe dar 400, obtuve ${resDraw.lastStatus()}`);
    assert(/jugable/i.test(resDraw.lastJson().error || ""), `el error debe mencionar carta jugable, obtuve '${resDraw.lastJson().error}'`);

    // Solo un comodín en mano: siempre es jugable -> también 400.
    const room2 = await gs.getRoom(roomId);
    room2.players = room2.players.map((p) =>
      p.playerId === creatorId ? { ...p, hand: [{ id: "t14b2", color: "wild", value: "wild", ownerId: creatorId }] } : p
    );
    await gs.setRoom(roomId, room2);
    const resDraw2 = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw2);
    assert(resDraw2.lastStatus() === 400, `con comodín en mano el robo debe dar 400, obtuve ${resDraw2.lastStatus()}`);
  });

  await runTest("penalidad +2/+4: robo forzoso permitido con jugada legal (drawPenalty decrece; jugar sigue bloqueado)", async () => {
    const { roomId, creatorId } = await setupPlayingGame("Ana14c", "Beto14c");
    const room = await gs.getRoom(roomId);
    const top = room.gameState.topCard;
    const playable = { id: "t14c1", color: top.color, value: top.value === "9" ? "8" : "9", ownerId: creatorId };
    room.players = room.players.map((p) => (p.playerId === creatorId ? { ...p, hand: [playable] } : p));
    room.gameState.drawPenalty = 2;
    room.gameState.drewThisTurn = false;
    room.gameState.currentPlayerId = creatorId;
    await gs.setRoom(roomId, room);

    const resDraw = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId }, "POST", "/api/game/draw"), resDraw);
    assert(resDraw.lastStatus() === 200, `penalidad activa: robo debe dar 200, obtuve ${resDraw.lastStatus()}`);
    const body = resDraw.lastJson();
    assert(body.drawnCard && body.drawnCard.id, "debe devolver la carta de penalidad");
    assert(body.drawPenalty === 1, `drawPenalty debe decrementar a 1, obtuve ${body.drawPenalty}`);

    // Jugar sigue bloqueado hasta resolver la penalidad.
    const resPlay = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId, cardId: "t14c1" }, "POST", "/api/game/play"), resPlay);
    assert(resPlay.lastStatus() === 400, `jugar con penalidad pendiente debe dar 400, obtuve ${resPlay.lastStatus()}`);
  });

  console.log("=== Test 15: activeColor (color vigente, también tras comodín) ===");
  await runTest("state/poll/start exponen activeColor; play con comodín responde el color elegido", async () => {
    const { roomId, creatorId } = await setupPlayingGame("Ana15", "Beto15");

    // Estado inicial: la superior nunca es comodín (drawInitialTopCard), así
    // que activeColor debe coincidir con su color.
    const resState = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState);
    assert(resState.lastStatus() === 200, `state debe dar 200, obtuve ${resState.lastStatus()}`);
    const s1 = resState.lastJson().gameState;
    assert(typeof s1.activeColor === "string" && s1.activeColor !== "wild", `activeColor inicial debe ser un color real, obtuve '${s1.activeColor}'`);
    assert(s1.activeColor === s1.topCard.color, "activeColor inicial debe coincidir con el color de la superior");

    // Jugar un comodín eligiendo azul: la respuesta y el estado deben exponerlo.
    // (El creador lleva una segunda carta: si jugara el comodín como única
    // carta ganaría la partida y /color respondería 400.)
    const room = await gs.getRoom(roomId);
    room.players = room.players.map((p) =>
      p.playerId === creatorId
        ? {
            ...p,
            hand: [
              { id: "w15", color: "wild", value: "wild", ownerId: creatorId },
              { id: "x15", color: COLORS4.find((c) => c !== room.gameState.topCard.color), value: room.gameState.topCard.value === "9" ? "8" : "9", ownerId: creatorId },
            ],
          }
        : p
    );
    room.gameState.currentPlayerId = creatorId;
    room.gameState.drawPenalty = 0;
    await gs.setRoom(roomId, room);
    const resPlay = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId, cardId: "w15", chosenColor: "blue" }, "POST", "/api/game/play"), resPlay);
    assert(resPlay.lastStatus() === 200, `play de comodín debe dar 200, obtuve ${resPlay.lastStatus()} (${JSON.stringify(resPlay.lastJson())})`);
    assert(resPlay.lastJson().activeColor === "blue", `la respuesta de play debe traer activeColor 'blue', obtuve '${resPlay.lastJson().activeColor}'`);
    assert(resPlay.lastJson().topCard.color === "blue", "topCard tras comodín lleva el color elegido");

    const resState2 = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState2);
    assert(resState2.lastJson().gameState.activeColor === "blue", "state debe exponer activeColor 'blue' tras el comodín");

    const resPoll = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/poll?roomId=${roomId}&playerId=${creatorId}&lastEventId=0`, { roomId, playerId: creatorId, lastEventId: "0" }), resPoll);
    assert(resPoll.lastStatus() === 200, `poll debe dar 200, obtuve ${resPoll.lastStatus()}`);
    assert(resPoll.lastJson().gameState.activeColor === "blue", "poll debe exponer activeColor 'blue'");

    // Sala legacy (partida en curso al redeploy): sin el campo persistido,
    // superior comodín 'wild' y último evento colorChosen en verde.
    const room2 = await gs.getRoom(roomId);
    delete room2.gameState.activeColor;
    room2.gameState.topCard = { id: "legacy15", color: "wild", value: "wild", ownerId: creatorId };
    room2.events = [
      ...(room2.events || []),
      { id: (room2.lastEventId || 0) + 1, type: "colorChosen", roomId, playerId: creatorId, timestamp: Date.now(), payload: { color: "green" } },
    ];
    room2.lastEventId = (room2.lastEventId || 0) + 1;
    await gs.setRoom(roomId, room2);
    const resState3 = makeRes();
    await gameHandler(makeReqObj(null, "GET", `/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState3);
    assert(resState3.lastJson().gameState.activeColor === "green", `sala legacy: activeColor debe derivarse del último colorChosen ('green'), obtuve '${resState3.lastJson().gameState.activeColor}'`);

    // Endpoint /color sobre una superior comodín: responde activeColor.
    const room3 = await gs.getRoom(roomId);
    room3.gameState.topCard = { id: "legacy15b", color: "wild", value: "wild", ownerId: creatorId };
    delete room3.gameState.activeColor;
    await gs.setRoom(roomId, room3);
    const resColor = makeRes();
    await gameHandler(makeReqObj({ roomId, playerId: creatorId, color: "red" }, "POST", "/api/game/color"), resColor);
    assert(resColor.lastStatus() === 200, `color debe dar 200, obtuve ${resColor.lastStatus()}`);
    assert(resColor.lastJson().activeColor === "red", `la respuesta de color debe traer activeColor 'red', obtuve '${resColor.lastJson().activeColor}'`);
  });

  console.log("=== Test 16: sin módulos .ts que dupliquen el nombre de un .js (shadowing en builds TS-first) ===");
  await runTest("shared/ y api/ no tienen pares .ts/.js con el mismo basename", async () => {
    // Causa de la regresión de producción del 2026-12-25 (500 en start/state
    // tras 79e65cd): shared/rules.ts legacy convivía con shared/rules.js y el
    // build TS-first de Vercel (esbuild) resolvía require("./rules") al .ts,
    // así que producción corría reglas viejas sin getActiveColor. Node local
    // resuelve .js y los tests no lo veían. Este test impide la recurrencia.
    const fs = require("fs");
    const path = require("path");
    const dirs = ["shared", "api", "api/rooms"];
    const bad = [];
    for (const dir of dirs) {
      const full = path.join(__dirname, dir);
      if (!fs.existsSync(full)) continue;
      for (const f of fs.readdirSync(full)) {
        if (f.endsWith(".ts")) {
          const jsTwin = f.replace(/\.ts$/, ".js");
          if (fs.existsSync(path.join(full, jsTwin))) bad.push(path.join(dir, f));
        }
      }
    }
    assert(bad.length === 0, `hay .ts que silencian a un .js homónimo (roto en Vercel): ${bad.join(", ")}`);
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
