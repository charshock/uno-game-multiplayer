// Validación de identificadores opacos proveídos por el cliente (playerId /
// clientId): string razonable, sin espacios ni caracteres de control. No se
// exige el formato interno "p-..." (los clientes pueden mandar sus propios
// tokens de reintento), solo que sean seguros de almacenar y comparar.
// Fuente única: la usan join (idempotencia de reentrada) y create
// (clientId del dispositivo del creador, para que join pueda reconocerlo).
function isValidOpaqueId(value) {
  return (
    typeof value === "string" &&
    value.length >= 3 &&
    value.length <= 64 &&
    /^[\w-]+$/.test(value)
  );
}

module.exports = { isValidOpaqueId };
