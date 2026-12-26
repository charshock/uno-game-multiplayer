# ¡Una! — Juego de cartas en línea familiar

Juego web de cartas tipo UNO para jugar con familia y amigos: salas por
link/código sin registro, 2 a 10 jugadores humanos, clásico completo de
112 cartas con apilar +2 y +4, botón ¡Una! y cachar, chat con emojis,
reconexión automática y revancha. Nombre provisional: cuando Char pase su
nick se cambia en `packages/client/src/config.ts` (y en
`packages/client/public/manifest.webmanifest` e `index.html`).

Documentos de diseño: `../docs/SDD-uno-familiar.md`, `ODD-uno-familiar.md`,
`TDD-uno-familiar.md`.

## Estructura

```
packages/
  engine/   Motor de reglas puro en TypeScript, con pruebas Vitest
  server/   Node + Socket.IO, salas en memoria, vistas personales
  client/   React + Vite + Tailwind + Motion, PWA básica
scripts/
  screenshots.mjs   Capturas reales con Chromium headless (4 jugadores por UI)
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

Pruebas (motor + servidor, incluye ronda completa con 4 clientes simulados):

```bash
npm test
```

Salud del servidor: `GET /health` → `{"ok":true,"game":"¡Una!","rooms":0}`

## Desplegar en el hosting de Char

Una sola instancia, un solo puerto, HTTPS y WebSockets persistentes.
El estado vive en memoria: **no escalar a varias instancias** y evitar
planes que duerman el servicio por inactividad (ODD §4).

### Opción A: Docker (recomendada)

```bash
docker build -t una-juego .
docker run -d --name una -p 3000:3000 -e PORT=3000 --restart unless-stopped una-juego
curl http://localhost:3000/health
```

Detrás del dominio/HTTPS del hosting, apunta el proxy al puerto 3000 y
habilita WebSockets (upgrade) para `/socket.io`.

### Opción B: Node directo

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
4. Congelar funciones el 30 de diciembre; no desplegar durante la partida
   (las salas en memoria se pierden al reiniciar).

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

## Fase 2 (preparada, no construida)

Packs Stack/Swap/Reverse/Speed (interruptores visibles en el lobby,
desactivados), modo mentiroso/sucio, No Mercy, equipos. El motor acepta
configuración de packs y cartas como datos para crecer sin reescribir.
