# Auditoría de seguridad/privacidad — ¡Una! (versión Cloudflare)

**Alcance:** versión Cloudflare (Workers + Durable Objects, plan Free), commit `06370d9` en `main` de `charshock/uno-game-multiplayer.git`, repo local `/var/lib/openbot/OpenBot/Shared/uno-game-plan`.  
**Referencia:** sección 6 del ODD (`/var/lib/openbot/OpenBot/Shared/Transfers/8c696a38-a1d1-42e9-9dee-400488c66dc2/ODD-uno-familiar.md`).  
**Mando:** solo hallazgos con severidad y archivo/línea. Sin cambios de código. El despliegue lo gestiona Edge; los fixes los coordina el usuario.

---

## Resumen

No se hallaron secretos en repo ni configs, el servidor valida cada jugada y el cliente nunca ve cartas ajenas, los códigos de sala tienen entropía real, el chat está libre de vectores XSS, las salas expiran por inactividad (~2h / 30min vacía) y la reconexión por token no permite suplantar a otro jugador.  
Hallazgos de endurecimiento (no bloqueantes): faltan cabecera CSP y otras cabeceras de seguridad en el Worker, y no hay rate-limit por IP al adivinar códigos de sala por WebSocket.

---

## Hallazgos

| # | Hallazgo | Severidad | Archivo:línea | Estado ODD §6 |
|---|----------|-----------|---------------|---------------|
| 1 | Secretos en repo/configs | — (no aplica) | `wrangler.jsonc:33-35` (solo `GAME_NAME`); no existe `.env`; `scripts/` sin secretos; historial git limpio (2 commits) | ✅ Cumple |
| 2 | Códigos de sala adivinables | Bajo | `packages/room/src/index.ts:73-88` | ⚠️ Cumple con nota |
| 3 | Servidor valida cada jugada; cliente no decide reglas ni recibe cartas ajenas | — (no aplica) | `packages/room/src/index.ts:459-476`; `packages/engine/src/index.ts:717-754`; `packages/room/src/index.ts:242-326` | ✅ Cumple |
| 4 | Chat: sin XSS/inyección en cliente | — (no aplica) | `packages/room/src/index.ts:514-537`; `packages/client/src/App.tsx:1336-1338` | ✅ Cumple |
| 5 | Salas expiran por inactividad (~2h) | — (no aplica) | `packages/room/src/index.ts:68,71,568-572`; alarma `packages/cloudflare/src/index.ts:143,388-407` | ✅ Cumple |
| 6 | Reconexión no permite suplantar a otro jugador | — (no aplica) | `packages/room/src/index.ts:334-353,367`; `packages/client/src/App.tsx:382,433` | ✅ Cumple |
| 7 | HTTPS sí; faltan CSP y cabeceras de seguridad del Worker | Medio | `packages/cloudflare/wrangler.jsonc` (sin `headers`); `packages/cloudflare/src/index.ts:41-77` (no añade cabeceras); `packages/client/index.html` (sin meta CSP) | ⚠️ Parcial |

---

## Detalle por punto del ODD §6

### 1. Sin secretos en repo ni configs — OK
**Evidencia:** `packages/cloudflare/wrangler.jsonc:33-35` declara solo `"GAME_NAME": "¡Una!"`. No hay `.env` en el árbol (`glob **/.env*` sin resultados), `scripts/` no contiene credenciales, y `git grep` sobre el historial (2 commits) no encontró claves API, contraseñas ni tokens reales. `README.md:97` declara "Ningún secreto en el repo" y coincide con lo inspeccionado.
**Clave:** Principio "Secretos nunca en fuente".  
**Riesgo residual:** ninguno por esta vía.  
**Follow-up:** mantener la regla al agregar variables de entorno (p. ej. claves de pago futuras): usar secrets de Cloudflare, nunca `vars` ni código.

### 2. Códigos de sala no adivinables (entropía real) — OK, con nota
**Evidencia:** `packages/room/src/index.ts:73-88`. `makeRoomCode()` genera 6 caracteres sobre alfabeto de 31 símbolos (sin `0/O` ni `1/I`) con `globalThis.crypto.getRandomValues` y rejection-sampling (`limit = 256 - (256 % 31) = 248`, sin sesgo de módulo). Espacio: 31⁶ ≈ 887,5 millones de códigos ≈ 29,7 bits. Creación limitada a 20 intentos (`packages/cloudflare/src/index.ts:50-60`) con comprobación de ocupación en el Durable Object (`packages/cloudflare/src/index.ts:154-156`).
**Clave:** criptografía segura (CSPRNG del entorno Web); sin sesgo de módulo.  
**Nota (no hallazgo):** 29,7 bits es suficiente para una partida familiar de una noche con TTL de 2h, pero no hay rate-limit por IP en el intento de adivinación de códigos vía `/ws/:code` (`packages/cloudflare/src/index.ts:64-73`). Un atacante online puede probar códigos; sin un token de jugador válido no puede hacer nada (todas las acciones requieren `join` con token conocido al socket), por lo que el impacto práctico es nulo para el modelo de amenaza familiar.
**Fix sugerido (opcional):** añadir rate-limit simple por IP/origen en el Worker antes de aceptar WebSockets o intentos de unión.
**Riesgo residual:** muy bajo; adivinar un código activo no concede capacidad de juego sin el token de sesión de alguien.

### 3. El servidor valida cada jugada; el cliente nunca decide reglas ni recibe cartas ajenas — OK
**Evidencia:** `packages/room/src/index.ts:459-476` (`action` impone `playerId` desde el socket, nunca del cliente, y ejecuta `applyAction` del motor). `packages/engine/src/index.ts:717-754` valida turno, pertenencia de la carta a la mano (`isPlayable`, :354), anuncios de modo mentiroso (`validateAnnouncement`, :672) y rechaza acciones ilegales. `packages/room/src/index.ts:242-326` (`buildView`) envía vista personal: `yourHand` solo del jugador consultor, `drawnCardId` solo al jugador de turno con protección contra la carta boca abajo de otro (:288-292); el resto de jugadores solo aparece con `cardCount`. Los eventos públicos (`game:events`) no revelan manos ajenas (`liarRevealed` muestra solo la carta retada, pública por diseño al reto). `configure` solo acepta claves booleanas conocidas (:393-396), sin inyección de config.
**Clave:** Complete Mediation, Server-side validation, Fail Securely.  
**Riesgo residual:** ninguno identificado. El cliente no puede jugar por otro, saltar turnos ni ver cartas ocultas.

### 4. Chat: sanitización de nombre/mensajes, sin XSS/inyección en el cliente — OK
**Evidencia:** `packages/room/src/index.ts:514-537` (`chat`: `trim`, `slice(0, 200)`, rechaza vacío, rate-limit 8 mensajes/5s, historial capped a 200). Los nombres y avatares se limpian en el servidor (`cleanName` :97-100, `cleanAvatar` :102-105). El cliente renderiza `m.text`, `m.name` y `m.avatar` mediante JSX (`packages/client/src/App.tsx:1336-1338`), que React escapa por defecto. Búsqueda de `innerHTML`, `dangerouslySetInnerHTML`, `document.write` y `eval(` en `packages/client/src` sin resultados.
**Clave:** Output encoding, Input validation.  
**Riesgo residual:** bajo. El único vector restante sería un cambio futuro que renderice chat con `innerHTML`; se recomienda mantener el render como texto y agregar una prueba que impida `innerHTML` sobre contenido de usuario.

### 5. Salas expiran por inactividad (~2h) — OK
**Evidencia:** `packages/room/src/index.ts:68` (`ROOM_TTL_MS = 2h`), :71 (`EMPTY_ROOM_TTL_MS = 30 min` si nadie conectado), :568-572 (`isExpired`). La alarma del Durable Object se reprograma en cada `persist` (`packages/cloudflare/src/index.ts:143`) y `alarm` borra la sala expirada (:388-407).
**Nota:** el ODD sugiere "2 h sin jugadores"; la implementación expira tras 2h de inactividad (con o sin jugadores conectados) y 30 min si está vacía — compatible y más restrictivo para salas vacías.  
**Riesgo residual:** ninguno.

### 6. Identidad de reconexión no permite suplantar a otro jugador — OK
**Evidencia:** cada jugador recibe `token = crypto.randomUUID()` (`packages/room/src/index.ts:367`), guardado en `localStorage` del cliente (`packages/client/src/App.tsx:433`). La reconexión busca al jugador por token (:334-353) y funciona también mid-partida. El token **no viaja en la URL**: el enlace es `/sala/CODIGO` solo (`packages/client/src/App.tsx:382`, `transport.ts:247-252` envía token solo en el payload del WebSocket).
**Clave:** bearer token no adivinable (122 bits).  
**Nota de diseño:** es un token bearer — quien posea el token entra como ese jugador; no expira mientras la sala viva; la única revocación es la expulsión del anfitrión (`kick`, que elimina al jugador de `room.players`, por lo que su token deja de coincidir). Aceptable para uso familiar sin cuentas, pero conviene documentarlo a los usuarios: no compartir el enlace de sesión si contiene credenciales (el enlace público no las contiene; el token vive en el navegador).
**Riesgo residual:** bajo en el modelo familiar; alto solo si el dispositivo se comparte o hay XSS (no hay XSS hoy, punto 4).

### 7. HTTPS obligatorio y cabeceras del Worker — PARCIAL (endurecimiento)
**Evidencia:** HTTPS viene de serie en `*.workers.dev` y Cloudflare gestiona el certificado de dominio propio (`DESPLIEGUE-CLOUDFLARE.md:58-65`). Sin embargo, el Worker no establece cabeceras de seguridad: `packages/cloudflare/wrangler.jsonc` no tiene bloque `headers`, `packages/cloudflare/src/index.ts:41-77` (`fetch`) no añade `Content-Security-Policy`, `X-Frame-Options` ni `X-Content-Type-Options`, y `packages/client/index.html` no lleva meta CSP. Los assets se sirven mediante `env.ASSETS.fetch` (:76) sin política de contenido.
**Clave:** Defense in Depth, Secure Defaults.  
**Fix sugerido:** agregar `headers` en `wrangler.jsonc` o establecer cabeceras en el `fetch` del Worker, al menos `Content-Security-Policy` (ej. `default-src 'self'; script-src 'self'` para la SPA compilada) y `X-Frame-Options: DENY` / `X-Content-Type-Options: nosniff`.  
**Riesgo residual:** bajo hoy (el cliente escapa correctamente y no hay vectores XSS), pero falta la defensa en profundidad que el ODD implica con "HTTPS obligatorio" como postura por defecto.

---

## Fuera de alcance de esta auditoría
- `packages/server/` (servidor Node legacy con Socket.IO): no forma parte de la versión Cloudflare; el paquete `room` se comparte y ya fue auditado arriba.
- Carpeta `.agents/` (skills de IA): datos de herramientas, no código del juego.
- Pruebas de penetración activa contra la instancia desplegada: no se desplegó ni se probó en vivo.

---

**Conclusión:** la versión Cloudflare cumple los requisitos de la sección 6 del ODD. No se requieren bloques de despliegue por seguridad. Los únicos hallazgos son de endurecimiento (CSP/cabeceras y rate-limit de adivinación de códigos), coordinables como mejoras posteriores.

*Solo reporte. Sin cambios de código. Despliegue a cargo de Edge; fixes coordinados por el usuario.*