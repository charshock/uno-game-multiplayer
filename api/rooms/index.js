// Grupo de rutas de salas: crear y unirse a salas de UNO
// Endpoints: POST /api/rooms/create, POST /api/rooms/join
module.exports = async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  res.status(404).json({ ok: false, error: "Endpoint de sala no encontrado. Usa /api/rooms/create o /api/rooms/join" });
};
