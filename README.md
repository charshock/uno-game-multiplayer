# ¡Una! — Juego de cartas en línea familiar

Juego web de cartas tipo UNO para jugar con familia y amigos: salas por
link/código sin registro, 2 a 10 jugadores humanos, clásico completo de
112 cartas con apilar +2 y +4, botón ¡Una! y cachar, chat con emojis,
reconexión automática y revancha. Además: 4 packs activables en el lobby
(Stack, Swap, Reverse, Speed), modo mentiroso/sucio y modo Sin piedad
(No Mercy). Nombre provisional: cuando Char pase su nick se cambia en
`packages/client/src/config.ts` (y en
`packages/client/public/manifest.webmanifest` e `index.html`).

Documentos de diseño: `../docs/SDD-uno-familiar.md`, `ODD-uno-familiar.md`,
`TDD-uno-familiar.md`.

## Estructura

```
packages/
  engine/     Motor de reglas puro en TypeScript, con pruebas Vitest
  room/       Lógica de salas compartida (vistas personales, validación)
  cloudflare/ Worker + Durable Objects: ruta de despliegue GRATIS
  server/     Node + WebSocket nativo, alternativa local/Docker
  client/     React + Vite + Tailwind + Motion, PWA básica
scripts/
  prueba-cloudflare.mjs  Prueba en vivo contra wrangler dev
  screenshots.mjs        Capturas reales con Chromium headless (4 jugadores por UI)
screenshots/        Capturas de celular y escritorio
```

## Correr en local

Requiere Node 22+.

```bash
npm install
npm run build     # compila engine, server y client
npm start         # sirve todo en http://localhost:3000
```

Desarrollo con recarga (servidor en :3000, cliente en :5173):

```bash
npm run dev
```

O el Worker de Cloudflare en local, igual que en producción (:8787):

```bash
npm run dev:cf
node scripts/prueba-cloudflare.mjs   # prueba en vivo con 4 clientes
```

Pruebas (motor + servidor, incluye ronda completa con 4 clientes simulados):

```bash
npm test
```

Salud del servidor: `GET /health` → `{"ok":true,"game":"¡Una!","rooms":0}`

## Desplegar GRATIS en Cloudflare (recomendado)

Workers + Durable Objects en el plan Free: sin pagar y sin tarjeta.
Una sala = un Durable Object con WebSocket que hiberna cuando nadie
juega; el estado se guarda en su storage SQLite y sobrevive reinicios.
Guía paso a paso para Char: **[DESPLIEGUE-CLOUDFLARE.md](DESPLIEGUE-CLOUDFLARE.md)**.

```bash
npm install
npx wrangler login   # autorizas en tu navegador, sin pegar contraseñas
npm run deploy       # compila todo y sube; imprime tu URL workers.dev
```

## Alternativa: Docker / Node (local o hosting propio)

Una sola instancia, un solo puerto, HTTPS y WebSockets persistentes.
El estado vive en memoria: **no escalar a varias instancias** y evitar
planes que duerman el servicio por inactividad (ODD §4). La lógica de
salas es la misma (`packages/room`); solo cambia el transporte.

```bash
docker build -t una-juego .
docker run -d --name una -p 3000:3000 -e PORT=3000 --restart unless-stopped una-juego
curl http://localhost:3000/health
```

Detrás del dominio/HTTPS del hosting, apunta el proxy al puerto 3000 y
habilita WebSockets (upgrade) para `/ws/*`. O Node directo:

```bash
npm ci
npm run build
PORT=3000 NODE_ENV=production npm start
```

Variables de entorno: `PORT` (default 3000), `GAME_NAME` (opcional).
Ningún secreto en el repo.

### Verificación tras desplegar (ODD §2)

1. Abrir el link en un celular **fuera** del Wi-Fi de casa.
2. Crear sala, entrar desde otro dispositivo con el link.
3. Jugar 3 turnos, cerrar y reabrir la pestaña: debe recuperar tu mano.
4. Congelar funciones el 30 de diciembre; no desplegar durante la partida.

## Reglas implementadas (SDD §6)

- Mazo moderno de 112: por color 0, dos 1-9, dos Salta, dos Reversa,
  dos +2; 7 comodines, 4 comodín +4 y 1 intercambiar manos.
- Apilar: ante +2 se apila +2 o +4; ante +4 solo +4; quien no apila roba
  todo el acumulado y pierde turno. Sin reto al +4.
- Gritar ¡Una! al bajar a una carta; si te cachan antes de que juegue el
  siguiente, robas 2.
- Robar 1 y bajarla si sirve; Reversa con 2 jugadores actúa como Salta.
- Terminar con +2/+4: el siguiente roba el castigo y luego puntos
  (número su valor, acción 20, comodín 50). Marcador acumulado y revancha.
- Sin bots y sin límite de turno. Desconectado: reconecta con su link;
  el anfitrión puede expulsarlo y la partida sigue.
- Servidor autoritativo: cada cliente solo recibe sus propias cartas.

## Fases 2-4: packs y modos (se activan en el lobby)

El anfitrión enciende/apaga en el lobby antes de iniciar. Los packs se
combinan entre sí y con un modo; **mentiroso y Sin piedad son excluyentes**
(encender uno apaga el otro). Cada pack activo agrega 16 cartas al mazo.

### 🧱 Pack Stack (¡Apílalo!)
Stack +1 y +2 de colores, comodín Stack +3 y comodín Stack # (iguala el
castigo pendiente: lo duplica). Apilado unificado: ante un castigo puedes
apilar cualquier carta Stack, o una carta de castigo de valor mayor o igual
al último (+2, +4, +6, +10, Reversa +2). Así, ante +4 no va un +2 (clásico),
pero sí un Stack +1. Sin castigo, las Stack de color se bajan por color y
dejan su castigo al siguiente.

### 🔀 Pack Swap (¡A intercambiar!)
Intercambia 1: eliges jugador, entregas una carta tuya y tomas una suya a
ciegas. Pasa manos: todas las manos rotan en la dirección del juego.

### ↩️ Pack Reverse (Reversa loca)
Reversa+Salta (revierte y salta al siguiente; con 2 jugadores juegas de
nuevo), Reversa +2 (revierte y el nuevo siguiente enfrenta +2 apilable),
comodín ¡NO U! (solo ante castigo: se lo regresas a quien te lo mandó) y
comodín Power Reversa (revierte y todos los demás roban 1).

### ⚡ Pack Speed (¡Velocidad!)
Velocidad ×2/×3: en ese turno bajas en total 2 o 3 cartas en cadena
(incluida la de velocidad), cada una coincidiendo con la mesa. Si no
completas, tocas el mazo y robas la diferencia. Otra carta de velocidad en
la cadena suma cartas extra.

### 🤫 Modo mentiroso/sucio
En tu turno puedes bajar cualquier carta **boca abajo** anunciando qué es
(número, salta, reversa, +2, comodín o +4; el anuncio debe encajar con la
mesa). El efecto anunciado se aplica y los demás pueden gritar
**¡MENTIRA!** antes de que el siguiente complete su jugada: si mintiste,
robas 4 y el efecto se cancela; si decías verdad, el acusador roba 4; si
nadie reta, la jugada vale como anunciada. El servidor conoce la carta
real y ningún cliente la recibe hasta revelarse.

### 💀 Modo Sin piedad (No Mercy)
Castigos comodín +6 y +10 apilables, el **7** intercambia tu mano con quien
elijas, el **0** pasa todas las manos en dirección, al robar sigues robando
hasta que salga una jugable, y con **25 cartas en mano quedas eliminado**
(tu mano vuelve al mazo). Gana quien se quede sin cartas o el último en pie.

Puntos: carta de pack de color 20; comodines de pack y +6/+10 valen 50.
