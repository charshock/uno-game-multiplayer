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

module.exports = { respondRoomNotFound };
