// Contrato de respuesta para "sala no encontrada" (compartido por state,
// poll, play/draw/..., join y start).
//
// Un getRoom() == null puede significar dos cosas muy distintas:
//   - Redis sano (o modo memoria pura en dev/tests): la sala REALMENTE no
//     existe -> 404 con notFound:true explícito para que el cliente distinga
//     sin ambigüedad.
//   - Almacenamiento degradado (Redis configurado pero en backoff tras un
//     fallo transitorio): la sala puede existir en Redis o en la memoria de
//     otro contenedor -> 503 con retryable:true. Un 404 acá MIENTE
//     ("no lo sé" se convierte en "no existe") y el cliente renuncia a una
//     sala que en realidad está viva.
const { isStorageDegraded } = require("./game-state");

function respondRoomNotFound(res) {
  if (isStorageDegraded()) {
    res.status(503).json({
      ok: false,
      retryable: true,
      error: "Almacenamiento temporalmente no disponible, reintentá",
    });
    return;
  }
  res.status(404).json({
    ok: false,
    notFound: true,
    error: "Sala no encontrada",
  });
}

// 503 para el lado ESCRITOR: la escritura NO llegó al almacenamiento
// compartido (Redis caído incluso tras los reintentos internos con backoff
// 200/400/800ms de setRoom/deleteRoom). La acción NO ocurrió y el handler no
// debe responder éxito: hacerlo crearía un estado fantasma que solo existe en
// la memoria de este contenedor y que ningún otro contenedor (ni ninguna
// lectura sana) va a ver. El modo memoria pura (Redis sin configurar) nunca
// llega acá: sus escrituras son exitosas por definición.
function respondStorageUnavailable(res, error) {
  res.status(503).json({
    ok: false,
    retryable: true,
    error: error || "Almacenamiento temporalmente no disponible, reintentá",
  });
}

module.exports = { respondRoomNotFound, respondStorageUnavailable };
