// Endpoints consolidados de juego UNO: state, play, draw, turn, uno, penalty, color, poll
// Todas las rutas /api/game/* se dirigen aquí mediante vercel.json
const { getRoom, setRoom, getStorageStatus, isRoomStale } = require("../shared/game-state");
const { parseRequestBody } = require("../shared/parse-body");
const { withErrorHandling } = require("../shared/with-error-handling");
const { respondRoomNotFound, respondStorageUnavailable } = require("../shared/respond-room-not-found");
const {
  validatePlayCard, applyCardPlay,
  validateDrawCard, applyDrawCard,
  advanceTurn,
  validateDeclareUno, applyDeclareUno,
  applyUnoPenalty,
  applyChooseColor,
} = require("../shared/rules");

// Agrega un evento y sella la actividad de la sala. TODA mutación del juego
// (play, draw, turn, uno, penalty, color) pasa por acá, así que lastActivityAt
// se actualiza en cada acción real. Las lecturas (state/poll) no llaman a esta
// función a propósito: una pestaña abierta no mantiene viva una sala muerta.
function addEvent(room, type, playerId, payload) {
  return {
    ...room,
    lastActivityAt: Date.now(),
    events: [
      ...(room.events || []),
      {
        id: (room.lastEventId || 0) + 1,
        type,
        roomId: room.roomId,
        playerId,
        timestamp: Date.now(),
        payload,
      },
    ],
    lastEventId: (room.lastEventId || 0) + 1,
  };
}

const parseBody = parseRequestBody;

// ---- Proyecciones seguras compartidas por state y poll ----
// Criterio único: los clientes nunca reciben las manos ajenas ni el mazo
// restante; solo información pública (topCard, tamanos, turno, UNO pendiente).

// Jugadores seguros: datos públicos + handSize. La mano de cada jugador viaja
// solo en `myHand` (la suya propia) en la respuesta de state/poll.
function buildSafePlayers(players) {
  return (players || []).map((p) => ({
    playerId: p.playerId,
    username: p.username,
    isCreator: p.isCreator,
    handSize: (p.hand || []).length,
    hasUnoDeclared: p.hasUnoDeclared,
    reaction: p.reaction,
  }));
}

// gameState seguro: sin `players` (manos de todos) ni `deck` (mazo restante).
function buildSafeGameState(gameState) {
  if (!gameState) return null;
  return {
    currentPlayerId: gameState.currentPlayerId,
    direction: gameState.direction,
    topCard: gameState.topCard,
    deckSize: gameState.deck.length,
    discardPileSize: gameState.discardPile.length,
    unoRequired: gameState.unoRequired,
    drawPenalty: gameState.drawPenalty,
    winnerId: gameState.winnerId,
  };
}

// Eventos seguros para poll: el evento cardDrawn NO debe revelar qué carta se
// robó (información oculta: solo quien roba la conoce). Se conserva el aviso
// público de "X robó una carta" con drawnCard: null. El resto de payloads es
// público por naturaleza (carta jugada -> descarte visible, color elegido,
// turno, penalidad).
function buildSafeEvents(events) {
  return (events || []).map((e) => {
    if (e && e.type === "cardDrawn" && e.payload && e.payload.drawnCard) {
      return { ...e, payload: { ...e.payload, drawnCard: null } };
    }
    return e;
  });
}

function getPath(req) {
  const url = req.url || "";
  const base = url.split("?")[0];
  return base.replace(/\/api\/game\/?/, "").toLowerCase();
}

// Persiste la sala mutada con fail-loud: setRoom reintentó Redis internamente
// (3 reintentos, backoff 200/400/800ms). Si igualmente no pudo escribir, la
// acción NO ocurrió en el almacenamiento compartido y respondemos 503
// retryable: anunciar éxito crearía un estado fantasma (la carta jugada/robada
// solo existiría en la memoria de este contenedor y el resto la seguiría sin
// ver). Devuelve true si la escritura quedó persistente.
async function persistRoomOrFail(res, roomId, room) {
  const write = await setRoom(roomId, room);
  if (write && write.ok === true) return true;
  respondStorageUnavailable(
    res,
    "No pudimos guardar la acción: el almacenamiento compartido está temporalmente no disponible. Reintentá."
  );
  return false;
}

module.exports = withErrorHandling(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const path = getPath(req);

  // ---------- GET /api/game/health ----------
  // Diagnóstico del almacenamiento (Redis vs fallback a memoria). Sirve para
  // investigar el 404 de producción tras crear/iniciar una sala: si Redis no
  // es alcanzable, las salas se guardan en memoria por-contenedor y no se
  // comparten entre la invocación de create y la de state.
  if (path === "health" && req.method === "GET") {
    const storage = await getStorageStatus();
    res.status(200).json({
      ok: true,
      service: "uno-game",
      storage,
      timestamp: Date.now(),
    });
    return;
  }

  // ---------- GET /api/game/state ----------
  if (path === "state" && req.method === "GET") {
    const { roomId, playerId } = req.query || {};
    if (!roomId || typeof roomId !== "string") {
      res.status(400).json({ ok: false, error: "roomId requerido" });
      return;
    }
    if (!playerId || typeof playerId !== "string") {
      res.status(400).json({ ok: false, error: "playerId requerido" });
      return;
    }
    const room = await getRoom(roomId);
    if (!room) {
      // 503 retryable si el almacenamiento está degradado; 404 notFound solo
      // con Redis sano (el 404 no debe mentir: "no lo sé" != "no existe").
      respondRoomNotFound(res);
      return;
    }
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
      return;
    }
    const safePlayers = buildSafePlayers(room.players);
    const safeState = buildSafeGameState(room.gameState);
    // RESUME: si la sala está "playing" y el playerId sigue en la sala, esta
    // respuesta ES el punto de reentrada: incluye miHand y el gameState completo
    // (oculto a rivales) para que el cliente vuelva a la partida sin join.
    // `stale` indica si la partida está abandonada (el creador puede reiniciarla).
    res.status(200).json({
      ok: true,
      roomId,
      status: room.status,
      players: safePlayers,
      gameState: safeState,
      myHand: player.hand,
      lastEventId: room.lastEventId || 0,
      lastActivityAt: room.lastActivityAt || room.createdAt || null,
      stale: isRoomStale(room),
    });
    return;
  }

  // ---------- GET /api/game/poll ----------
  // Sincronización incremental: devuelve solo los eventos nuevos desde
  // lastEventId (long-polling hasta 25s si no hay eventos). Esta sección debe
  // estar ANTES del gate de "solo POST" de abajo: estaba después y el endpoint
  // respondía 405 (código muerto). Respuesta sanitizada con el mismo criterio
  // que state: myHand propio, players con handSize (nunca manos ajenas),
  // gameState sin manos ni mazo, y eventos cardDrawn sin la carta robada.
  if (path === "poll" && req.method === "GET") {
    const { roomId: qRoomId, playerId: qPlayerId, lastEventId } = req.query || {};
    if (!qRoomId || typeof qRoomId !== "string") {
      res.status(400).json({ ok: false, error: "roomId requerido" });
      return;
    }
    if (!qPlayerId || typeof qPlayerId !== "string") {
      res.status(400).json({ ok: false, error: "playerId requerido" });
      return;
    }
    const fromEventId = parseInt(lastEventId || "0", 10);
    if (isNaN(fromEventId) || fromEventId < 0) {
      res.status(400).json({ ok: false, error: "lastEventId inválido" });
      return;
    }
    const room = await getRoom(qRoomId);
    if (!room) {
      respondRoomNotFound(res);
      return;
    }
    const qPlayer = room.players.find((p) => p.playerId === qPlayerId);
    if (!qPlayer) {
      res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
      return;
    }

    const buildPollResponse = (currentRoom, playerId, events) => {
      const maxEventId = events.length > 0 ? Math.max(...events.map((e) => e.id)) : fromEventId;
      const playerNow = currentRoom.players.find((p) => p.playerId === playerId);
      return {
        ok: true,
        roomId: qRoomId,
        lastEventId: maxEventId,
        events,
        status: currentRoom.status,
        gameState: buildSafeGameState(currentRoom.gameState),
        players: buildSafePlayers(currentRoom.players),
        myHand: playerNow ? playerNow.hand || [] : [],
        lastActivityAt: currentRoom.lastActivityAt || currentRoom.createdAt || null,
        stale: isRoomStale(currentRoom),
      };
    };

    const newEvents = buildSafeEvents((room.events || []).filter((e) => e.id > fromEventId));
    if (newEvents.length > 0) {
      return res.status(200).json(buildPollResponse(room, qPlayerId, newEvents));
    }

    // Long polling: esperar eventos nuevos hasta 25s (204 si expira).
    const LONG_POLL_TIMEOUT_MS = 25000;
    const POLL_INTERVAL_MS = 1000;
    const startTime = Date.now();
    const checkInterval = setInterval(async () => {
      const currentRoom = await getRoom(qRoomId);
      if (!currentRoom) {
        clearInterval(checkInterval);
        return respondRoomNotFound(res);
      }
      const latestEvents = buildSafeEvents((currentRoom.events || []).filter((e) => e.id > fromEventId));
      if (latestEvents.length > 0) {
        clearInterval(checkInterval);
        return res.status(200).json(buildPollResponse(currentRoom, qPlayerId, latestEvents));
      }
      if (Date.now() - startTime >= LONG_POLL_TIMEOUT_MS) {
        clearInterval(checkInterval);
        return res.status(204).end();
      }
    }, POLL_INTERVAL_MS);
    return;
  }

  // ---------- POST endpoints ----------
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Método no permitido" });
    return;
  }

  let body;
  try { body = await parseBody(req); }
  catch { res.status(400).json({ ok: false, error: "Cuerpo inválido" }); return; }

  const { roomId, playerId } = body || {};

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }
  if (!playerId || typeof playerId !== "string") {
    res.status(400).json({ ok: false, error: "playerId requerido" });
    return;
  }

  const room = await getRoom(roomId);
  if (!room) {
    respondRoomNotFound(res);
    return;
  }
  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
    return;
  }

  // ---------- POST /api/game/play ----------
  if (path === "play") {
    if (room.status !== "playing") {
      res.status(400).json({ ok: false, error: "La partida no está en curso" });
      return;
    }
    if (room.gameState.currentPlayerId !== playerId) {
      res.status(403).json({ ok: false, error: "No es tu turno" });
      return;
    }
    const { cardId, chosenColor } = body;
    if (!cardId || typeof cardId !== "string") {
      res.status(400).json({ ok: false, error: "cardId requerido" });
      return;
    }
    const validation = validatePlayCard(room, playerId, cardId, chosenColor);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.error });
      return;
    }
    const { room: updatedRoom, penaltyCards, unoRequired } = applyCardPlay(room, playerId, cardId, chosenColor);
    const roomWithEvent = addEvent(updatedRoom, "cardPlayed", playerId, { cardId, chosenColor, penaltyCards, unoRequired, currentPlayerId: updatedRoom.gameState.currentPlayerId });
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({
      ok: true, roomId, currentPlayerId: updatedRoom.gameState.currentPlayerId,
      topCard: updatedRoom.gameState.topCard, penaltyCards, unoRequired,
      winnerId: updatedRoom.gameState.winnerId, message: "Carta jugada",
    });
    return;
  }

  // ---------- POST /api/game/draw ----------
  if (path === "draw") {
    if (room.status !== "playing") {
      res.status(400).json({ ok: false, error: "La partida no está en curso" });
      return;
    }
    if (room.gameState.currentPlayerId !== playerId) {
      res.status(403).json({ ok: false, error: "No es tu turno" });
      return;
    }
    const validation = validateDrawCard(room, playerId);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.error });
      return;
    }
    const { room: updatedRoom, drawnCard } = applyDrawCard(room, playerId);
    const roomWithEvent = addEvent(updatedRoom, "cardDrawn", playerId, { drawnCard: drawnCard ? { id: drawnCard.id, color: drawnCard.color, value: drawnCard.value } : null, drawPenalty: updatedRoom.gameState.drawPenalty });
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({
      ok: true, roomId,
      drawnCard: drawnCard ? { id: drawnCard.id, color: drawnCard.color, value: drawnCard.value } : null,
      drawPenalty: updatedRoom.gameState.drawPenalty,
      message: drawnCard ? "Carta robada" : "No se pudo robar",
    });
    return;
  }

  // ---------- POST /api/game/turn ----------
  if (path === "turn") {
    if (!room.gameState) {
      res.status(400).json({ ok: false, error: "No hay partida en curso" });
      return;
    }
    const updatedRoom = advanceTurn(room);
    const roomWithEvent = addEvent(updatedRoom, "turnAdvanced", playerId, { currentPlayerId: updatedRoom.gameState.currentPlayerId });
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({ ok: true, roomId, currentPlayerId: updatedRoom.gameState.currentPlayerId, message: "Turno avanzado" });
    return;
  }

  // ---------- POST /api/game/uno ----------
  if (path === "uno") {
    if (room.status !== "playing") {
      res.status(400).json({ ok: false, error: "La partida no está en curso" });
      return;
    }
    const validation = validateDeclareUno(room, playerId);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.error });
      return;
    }
    const updatedRoom = applyDeclareUno(room, playerId);
    const roomWithEvent = addEvent(updatedRoom, "unoDeclared", playerId, {});
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({ ok: true, roomId, playerId, message: "UNO declarado" });
    return;
  }

  // ---------- POST /api/game/penalty ----------
  if (path === "penalty") {
    if (room.status !== "playing") {
      res.status(400).json({ ok: false, error: "La partida no está en curso" });
      return;
    }
    if (!room.gameState.unoRequired.includes(playerId)) {
      res.status(400).json({ ok: false, error: "Este jugador no tiene UNO pendiente" });
      return;
    }
    const updatedRoom = applyUnoPenalty(room, playerId);
    const roomWithEvent = addEvent(updatedRoom, "unoPenalty", playerId, { penaltyCards: 2 });
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({ ok: true, roomId, playerId, message: "Penalidad aplicada: roba 2 cartas" });
    return;
  }

  // ---------- POST /api/game/color ----------
  if (path === "color") {
    const VALID_COLORS = ["red", "yellow", "green", "blue"];
    if (room.status !== "playing") {
      res.status(400).json({ ok: false, error: "La partida no está en curso" });
      return;
    }
    const topCard = room.gameState.topCard;
    if (topCard.color !== "wild") {
      res.status(400).json({ ok: false, error: "La carta en juego no es un comodín" });
      return;
    }
    const { color } = body;
    if (!color || !VALID_COLORS.includes(color)) {
      res.status(400).json({ ok: false, error: "Color inválido. Usa: red, yellow, green o blue" });
      return;
    }
    const updatedRoom = applyChooseColor(room, playerId, color);
    const roomWithEvent = addEvent(updatedRoom, "colorChosen", playerId, { color });
    if (!(await persistRoomOrFail(res, roomId, roomWithEvent))) return;
    res.status(200).json({ ok: true, roomId, topCard: updatedRoom.gameState.topCard, message: "Color elegido" });
    return;
  }

  res.status(404).json({ ok: false, error: "Endpoint no encontrado" });
});
