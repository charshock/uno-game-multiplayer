const API_BASE = process.env.NODE_ENV === "development"
  ? "http://localhost:3000/api"
  : "/api";

const SESSION_KEY = "uno_session_id";
const CLIENT_ID_KEY = "uno-client-id";

function getSessionToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(SESSION_KEY);
}

function setSessionToken(token) {
  if (typeof window === "undefined") return;
  localStorage.setItem(SESSION_KEY, token);
}

/* Genera un clientId estable por dispositivo una sola vez y lo persiste en
 * localStorage. Se envía en cada join para que el servidor pueda deduplicar
 * joins duplicados sin crear jugadores fantasmas. Retrocompatible: si no se
 * envía, el backend funciona igual. */
export function getClientId() {
  if (typeof window === "undefined") return null;
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

async function request(path, body) {
  const headers = { "Content-Type": "application/json" };
  const token = getSessionToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  // Guardar el token de sesión si el servidor lo devuelve
  if (res.ok) {
    const data = await res.json().catch(() => ({}));
    if (data.sessionId) setSessionToken(data.sessionId);
    return data;
  }

  const err = await res.json().catch(() => ({}));
  const error = new Error(err.error || `Error ${res.status}`);
  error.status = res.status;
  error.retryable = err.retryable;
  error.notFound = err.notFound;
  throw error;
}

async function requestGet(path) {
  const headers = { "Content-Type": "application/json" };
  const token = getSessionToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: "GET",
    headers,
  });

  if (res.ok) {
    const data = await res.json().catch(() => ({}));
    if (data.sessionId) setSessionToken(data.sessionId);
    return data;
  }

  const err = await res.json().catch(() => ({}));
  const error = new Error(err.error || `Error ${res.status}`);
  error.status = res.status;
  error.retryable = err.retryable;
  error.notFound = err.notFound;
  throw error;
}

/* Salas — el servidor genera roomId y playerId; el cliente solo envía username.
   create acepta clientId opcional para reentrada idempotente del creador. */
export function createRoom(username, clientId) {
  return request("/rooms/create", { username, clientId: clientId || getClientId() });
}

export function joinRoom(roomId, username, clientId, playerId) {
  return request("/rooms/join", { roomId, username, clientId: clientId || getClientId(), playerId });
}

/* Iniciar partida — solo el creador, validado server-side */
export function startRoom(roomId, playerId) {
  return request("/rooms/start", { roomId, playerId });
}

/* Juego */
export function getGameState(roomId, playerId) {
  return requestGet(`/game/state?roomId=${encodeURIComponent(roomId)}&playerId=${encodeURIComponent(playerId)}`);
}

export function advanceTurn(roomId, playerId) {
  return request("/game/turn", { roomId, playerId });
}

export function playCardApi(roomId, playerId, cardId, chosenColor) {
  return request("/game/play", { roomId, playerId, cardId, chosenColor });
}

export function drawCardApi(roomId, playerId) {
  return request("/game/draw", { roomId, playerId });
}

export function declareUnoApi(roomId, playerId) {
  return request("/game/uno", { roomId, playerId });
}

export function unoPenaltyApi(roomId, playerId) {
  return request("/game/penalty", { roomId, playerId });
}

export function chooseColorApi(roomId, playerId, color) {
  return request("/game/color", { roomId, playerId, color });
}

export { API_BASE };
