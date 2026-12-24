// Helper para parsear el cuerpo de la request de forma robusta.
// En Vercel el runtime puede entregar el body de varias formas:
//   1. Ya parseado como objeto en req.body (cuando el runtime lo hace automaticamente)
//   2. Como string crudo en req.body
//   3. Como Buffer en req.body
//   4. No exponerlo en req.body y dejarlo disponible solo en el stream (req.on('data'))
// Este helper maneja los cuatro casos sin lanzar errores.

function parseRequestBody(req) {
  // Caso 1: el runtime ya parseo el body como objeto
  if (req.body !== null && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }
  // Caso 2: el body es un Buffer (datos crudos)
  if (Buffer.isBuffer(req.body)) {
    try {
      return Promise.resolve(JSON.parse(req.body.toString("utf8") || "{}"));
    } catch {
      return Promise.reject(new Error("Cuerpo inválido"));
    }
  }
  // Caso 3: el body es un string (no parseado)
  if (typeof req.body === "string" && req.body.length > 0) {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch {
      return Promise.reject(new Error("Cuerpo inválido"));
    }
  }
  // Caso 4: no hay body en req.body, leer del stream
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); }
      catch (e) { reject(new Error("Cuerpo inválido")); }
    });
    req.on("error", reject);
  });
}

module.exports = { parseRequestBody };
