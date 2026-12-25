// Endpoint consolidado de autenticación: validate
const { parseRequestBody } = require("../shared/parse-body");
const { withErrorHandling } = require("../shared/with-error-handling");
const MAX_USERNAME_LENGTH = 32;
const USERNAME_PATTERN = /^[a-zA-Z0-9áéíóúñüÁÉÍÓÚÑÜ _\-]+$/;

const parseBody = parseRequestBody;

function getPath(req) {
  const url = req.url || "";
  const base = url.split("?")[0];
  return base.replace(/\/api\/auth\/?/, "").toLowerCase();
}

module.exports = withErrorHandling(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  const path = getPath(req);

  if (path === "validate" && req.method === "POST") {
    let body;
    try { body = await parseBody(req); }
    catch { res.status(400).json({ ok: false, error: "Cuerpo inválido" }); return; }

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
    res.status(200).json({ ok: true, username: cleanUsername, message: "Nombre de usuario válido" });
    return;
  }

  res.status(404).json({ ok: false, error: "Endpoint no encontrado" });
});
