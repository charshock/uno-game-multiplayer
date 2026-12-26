# ¡Una! — Juego de cartas en línea familiar

Juego web de cartas tipo UNO para jugar con familia y amigos: salas por
link/código sin registro, 2 a 10 jugadores humanos, clásico completo de
112 cartas con apilar +2 y +4, botón ¡Una! y cachar, chat y reacciones
😀 a un toque,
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
  prueba-cloudflare.mjs       Prueba en vivo contra wrangler dev
  prueba-modos-cloudflare.mjs Mentiroso (verdad+mentira) y Sin piedad (7, 0, +10, eliminación) en vivo
  prueba-salida-host.mjs      Host sale/regresa (lobby y partida), interino y regla de casa en vivo
  prueba-expulsiones-reacciones.mjs Sacar desconectado/conectado y reacciones en vivo
  screenshots-expulsiones.mjs Capturas: desconectado con botón Sacar y reacciones
  screenshots-cambios.mjs     Capturas del interruptor de regla, botón de menú y regreso a la sala
  screenshots.mjs             Capturas reales con Chromium headless (4 jugadores por UI)
  screenshots-fases.mjs       Capturas de packs y mentiroso
  screenshots-modos.mjs       Capturas de ayuda, ventana de reto, revelación y Sin piedad
screenshots/        Capturas de celular y escritorio
```

## Correr en local

Requiere Node 22.19+ (recomendado 24 LTS; Wrangler exige ≥22.19).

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
- 🏠 Regla de la casa **«Comer hasta que salga jugable»**, activada por
  defecto (interruptor en el lobby, visible para todos): si no tienes
  carta que encaje, comes del mazo hasta que salga una del color vigente
  o que coincida por número/símbolo; las comidas se quedan en tu mano y
  la última, la jugable, la bajas o te la quedas y pasas. La mesa dice
  cuántas comiste. Al apagarla se juega la **regla oficial** de Mattel:
  robar solo 1, bajarla si sirve y si no, pasa el turno. Aplica a
  clásico, packs y mentiroso; en Sin piedad siempre se come hasta
  jugable. Ante un castigo no se come hasta jugable: apilas o robas el
  acumulado. Reversa con 2 jugadores actúa como Salta.
- Terminar con +2/+4: el siguiente roba el castigo y luego puntos
  (número su valor, acción 20, comodín 50). Marcador acumulado y revancha.
- **Temporizador de turno (20 s)**: si tu turno vence sin que hagas nada,
  robas 1 carta (castigo) y el turno pasa automáticamente. El timer se
  reinicia con cada acción y cada cambio de turno; la vista expone
  `turnDeadlineAt` (epoch ms) y el servidor emite el evento
  `turnTimeout` dentro de `game:events`. Sin bots.
- **Salir al menú (botón 🏠 Menú),
  cerrar la pestaña o desconectarse no pierde el asiento**: se regresa
  con el mismo link/código y se recupera el lugar y la mano, en lobby
  y en partida. Si quien sale es el anfitrión, otro jugador conectado
  queda de **anfitrión interino** (configura, inicia, revancha) y el
  dueño recupera el rol al volver; el interino no puede expulsar al
  dueño. Solo la expulsión por el anfitrión (su token ya no puede
  volver a esa partida) o que la sala expire (30 min sin nadie
  conectado / 2 h de inactividad) impiden el regreso. El menú inicial
  ofrece «Volver a tu sala» con el asiento guardado.
- **Sacar a un jugador que traba la partida** 🚪: si alguien se
  desconecta en su turno, la mesa lo dice («Esperando a X…») y el
  anfitrión efectivo ve un botón **🚪 Sacar** grande en su tarjeta (en
  partida también puede sacar a un conectado, con confirmación; el
  interino no puede sacar al dueño). Al sacarlo, **sus cartas regresan
  al mazo y se rebarajan**, el turno avanza al siguiente vivo si era el
  suyo (el castigo pendiente lo enfrenta ese siguiente), hay aviso en
  la mesa y en el chat, y si quedan 2 la ronda termina con ganador. El
  sacado no vuelve con su token a esa partida; en el lobby de la
  siguiente ronda el bloqueo se levanta y el anfitrión decide si lo
  deja entrar de nuevo como jugador nuevo.
- **Reacciones a un toque** 😀: botón flotante redondo en la esquina de
  la mesa (y del lobby) que despliega 8 reacciones rápidas
  (😂 😱 😡 👏 🔥 💀 🤥 🎉) en una fila flotante semitransparente, sin
  quitarle espacio al juego ni tapar tu mano. La elegida vuela grande
  sobre el avatar de quien la mandó y se desvanece; no va al historial
  del chat y tiene rate-limit suave anti-spam. El chat sigue en su
  botón 💬 de siempre.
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
mesa: color vigente, mismo número/símbolo que la de arriba, o comodín).
El efecto anunciado se aplica de inmediato. **Cualquiera menos quien bajó**
puede gritar **¡MENTIRA!** hasta que el siguiente complete su jugada
(jugar, robar o pasar); no hay reloj, como pidió la familia. La mesa
muestra la ventana abierta y hasta cuándo dura.

- Si mintió: roba 4, el efecto anunciado se cancela y la mesa queda como
  la carta real (su color; si era comodín, vuelve el color de antes del
  farol). El turno regresa a quien le tocaba (al saltado, al de la reversa
  o a la víctima del castigo). Si ya había un castigo antes del farol, el
  mentiroso lo sigue enfrentando él: no se lo salta mintiendo.
- Si decía verdad: el acusador roba 4 y el efecto anunciado se queda.
  Anunciar comodín con la carta de intercambiar manos cuenta como verdad.
- Si nadie reta: la jugada vale como anunciada y **la carta nunca se
  revela**; mientras siga arriba del descarte se coincide contra el
  anuncio, no contra la carta real. El historial corto de la mesa recuerda
  el último farol y cómo terminó.
- Última carta boca abajo: la victoria espera la ventana. Si nadie reta
  antes de que el siguiente juegue, gana la ronda; con castigo anunciado,
  primero se cobra el castigo. Si lo retan y mintió, roba 4 y sigue.
- Ante un castigo solo se anuncia +2 o comodín +4 que alcance a apilar.
  Tras robar, solo la carta robada puede bajar, también boca abajo. En
  cadena speed no hay faroles. Al robar sin castigo rige la regla de la
  casa (comer hasta jugable, o solo 1 si se apagó) y tras comer solo la
  última carta puede bajar, también boca abajo. Se combina con los
  packs; es excluyente
  con Sin piedad. Ayuda de reglas dentro del juego (❓ en lobby y mesa).
  El servidor conoce la carta real y ningún cliente la recibe hasta el reto.

### 💀 Modo Sin piedad (No Mercy)
Castigos comodín **+6 y +10** apilables solo con igual o mayor (+10 solo
con +10; con pack Stack, la familia stack apila siempre, como en el
apilado unificado). El **7** intercambia tu mano completa con quien
elijas y el **0** pasa todas las manos en la dirección del juego. Al
robar sin castigo sigues robando hasta que salga una jugable (las demás
se quedan en tu mano; la jugable puedes bajarla o pasar). Con **25 cartas
en mano quedas eliminado** 💀 —aunque la carta que te llevó a 25 fuera
jugable— y tu mano se baraja de vuelta al mazo; el medidor de peligro
(verde/amarillo/rojo hacia 25) avisa en cada jugador. Gana quien se quede
sin cartas o el último en pie; los puntos cuentan solo las manos vivas.

Decisiones de borde: si tu última carta es un **7** o un **0**, la mano
vacía pasa a otra persona y **gana esa persona**. Quien roba un castigo y
se elimina con un ganador en espera igual deja contar los puntos. Si el
mazo se agota y todo está en manos, el color vigente **rota solo** cada
vez que alguien no puede robar, para que la ronda no se trabe. Ayuda de
reglas dentro del juego (❓ en lobby y mesa).

Puntos: carta de pack de color 20; comodines de pack y +6/+10 valen 50.
