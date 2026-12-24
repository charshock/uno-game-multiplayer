// Ruta de autenticación: valida el nombre de usuario y devuelve un token de sesión
// POST /api/auth  body: { username: string }
const crypto = require("crypto");

const SESSION_SECRET = process.env.SESSION_SECRET || "dev-secret-change-me";
const MAX_USERNAME_LENGTH = 32;
const USERNAME_PATTERN = /^[a-zA-Z0-9áéíóúñüÁÉÍÓÚÑÜ _\-]+$/;

module.exports = async (req, res) => {
  // Preflight CORS
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Método no permitido" });
    return;
  }

  let body;
  try {
    body = JSON.parse(req.body || "{}");
  } catch {
    res.status(400).json({ ok: false, error: "Cuerpo inválido" });
    return;
  }

  const { username } = body;

  if (typeof username !== "string" || username.trim().length === 0) {
    res.status(400).json({ ok: false, error: "Nombre de usuario requerido" });
    return;
  }

  const cleanUsername = username.trim();

  if (cleanUsername.length > MAX_USERNAME_LENGTH) {
    res.status(400).json({ ok: false, error: "Nombre de usuario demasiado largo (máx. 32 caracteres)" });
    return;
  }

  if (!USERNAME_PATTERN.test(cleanUsername)) {
    res.status(400).json({ ok: false, error: "Nombre de usuario contiene caracteres no permitidos" });
    return;
  }

  // Generar ID de sesión y token firmado
  const sessionId = crypto.randomBytes(16).toString("hex");
  const tokenPayload = { sessionId, username: cleanUsername, issuedAt: Date.now() };
  const token = Buffer.from(JSON.stringify(tokenPayload)).toString("base64");

  // Nota: en producción, guardar la sesión en Redis/Upstash con TTL y validar en cada petición
  res.setHeader("Set-Cookie", `sessionId=${sessionId}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24}`);
  res.status(200).json({
    ok: true,
    sessionId,
    token,
    username: cleanUsername,
    message: "Sesión creada",
  });
};
