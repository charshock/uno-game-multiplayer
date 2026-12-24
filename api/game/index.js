// Grupo de rutas de juego: estado y turnos de una partida de UNO
// Endpoints: POST /api/game/state, POST /api/game/turn, POST /api/game/play, POST /api/game/draw, POST /api/game/uno, POST /api/game/penalty, POST /api/game/color
module.exports = async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  res.status(404).json({ ok: false, error: "Endpoint de juego no encontrado. Usa /api/game/state, /api/game/turn, /api/game/play, /api/game/draw, /api/game/uno, /api/game/penalty o /api/game/color" });
};
