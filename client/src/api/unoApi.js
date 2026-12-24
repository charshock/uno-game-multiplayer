const API_BASE = process.env.NODE_ENV === "development"
  ? "http://localhost:3000/api"
  : "/api";

const SESSION_KEY = "uno_session_id";

function getSessionToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(SESSION_KEY);
}

function setSessionToken(token) {
  if (typeof window === "undefined") return;
  localStorage.setItem(SESSION_KEY, token);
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
  throw new Error(err.error || `Error ${res.status}`);
}

/* Salas */
export function createRoom(creatorId, username) {
  return request("/rooms/create", { creatorId, username });
}

export function joinRoom(roomId, playerId, username) {
  return request("/rooms/join", { roomId, playerId, username });
}

/* Juego */
export function getGameState(roomId, playerId) {
  return request("/game/state", { roomId, playerId });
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
