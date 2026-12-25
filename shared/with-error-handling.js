// Wrapper que garantiza que un handler serverless nunca lance una excepción
// no capturada. Ante cualquier error inesperado responde 500 con JSON en vez
// de crashear (en Vercel un crash se traduce en FUNCTION_INVOCATION_FAILED).
//
// Uso:
//   const { withErrorHandling } = require("../shared/with-error-handling");
//   module.exports = withErrorHandling(async (req, res) => { ... });

function withErrorHandling(handler) {
  return async function wrappedHandler(req, res) {
    try {
      await handler(req, res);
    } catch (e) {
      // Loguear el error completo para diagnóstico en Vercel (logs de función)
      console.error("[api] Error inesperado en handler:", e && (e.stack || e.message));
      try {
        if (res && typeof res.status === "function" && typeof res.json === "function") {
          // Solo enviar la respuesta si todavía no se enviaron headers
          if (res.headersSent === true) {
            if (typeof res.end === "function") res.end();
          } else {
            res.status(500).json({ ok: false, error: "Error interno del servidor" });
          }
        } else if (res && typeof res.end === "function") {
          res.end();
        }
      } catch (sendErr) {
        // Si ya no se puede responder, al menos no relanzar (evitar crash)
        console.error("[api] No se pudo enviar respuesta de error:", sendErr && sendErr.message);
      }
    }
  };
}

module.exports = { withErrorHandling };
