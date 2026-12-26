# Desplegar ¡Una! en Cloudflare (gratis)

El juego corre en **Cloudflare Workers + Durable Objects** con el plan
**Free**: no pagas nada y no necesitas meter tarjeta. Cada sala de juego
es un Durable Object con su WebSocket; el cliente (la página) lo sirve el
mismo Worker. No hay servidor que se duerma: la sala hiberna cuando nadie
juega y despierta con el siguiente mensaje, sin perder la partida.

## Requisitos

- Node **22.19 o más nuevo** en tu PC (recomendado: el 24 LTS actual).
  Ojo: un Node 22 viejo (22.0–22.18) no alcanza, Wrangler lo rechaza.
  Revisa el tuyo con `node -v`.
- Tu cuenta de Cloudflare (la gratuita sirve).

## Desplegar (3 comandos)

Descomprime el ZIP y entra a la carpeta `app` que trae adentro.
Desde esa carpeta (donde está este archivo y el `package.json`):

```bash
npm install
npx wrangler login
npm run deploy
```

1. `npm install` baja las dependencias.
2. `npx wrangler login` abre tu navegador para autorizar con tu cuenta de
   Cloudflare. **El login lo haces tú en el navegador; nunca pegues tu
   contraseña ni tokens en ningún chat.**
3. `npm run deploy` compila el motor, la lógica de salas y el cliente, y
   sube todo a Cloudflare.

Al terminar, Wrangler imprime tu URL, algo como:

```
https://una-juego.<tu-subdominio>.workers.dev
```

Esa es la liga del juego: ábrela, crea una sala y comparte el link
`/sala/CODIGO` con tu familia. Funciona en celular y computadora, sin
registro.

Para volver a desplegar tras un cambio, repite solo `npm run deploy`.
Ojo: desplegar reinicia las conexiones; no despliegues en plena partida
(los jugadores pueden reconectar con su link y recuperan su mano, pero
mejor no arriesgar la noche).

## Probar en tu PC antes de desplegar

```bash
npm run dev:cf
```

Levanta el mismo Worker en local (por defecto `http://localhost:8787`),
con Durable Objects simulados. Para el desarrollo clásico con recarga de
la interfaz sigue existiendo `npm run dev` (servidor Node local).

## Dominio propio (opcional)

Si tienes un dominio en tu cuenta de Cloudflare:

1. Entra a [dash.cloudflare.com](https://dash.cloudflare.com) →
   **Workers & Pages** → `una-juego` → **Settings** → **Domains & Routes**.
2. **Add** → **Custom Domain** y escribe p. ej. `juego.tudominio.com`.
3. Cloudflare crea el registro y el certificado HTTPS solo.

Sin dominio propio, la URL `workers.dev` funciona igual de bien.

## Límites del plan gratis (y por qué no te afectan)

- **100,000 peticiones al día.** Abrir el WebSocket cuenta 1; los
  mensajes que manda cada jugador cuentan **20 a 1** (100 mensajes = 5
  peticiones); los mensajes que el servidor empuja no cuentan. Una noche
  familiar de 10 jugadores jugando horas usa unos miles, no cien mil.
- **Si te pasaras del límite, no te cobran**: Cloudflare deja de
  responder hasta el reinicio diario (00:00 UTC). Sin tarjeta registrada
  no hay forma de que te llegue un cargo.
- Las salas inactivas se borran solas a las 2 horas de la última
  actividad. El marcador vive mientras la sala exista.

## Ver logs

```bash
npx wrangler tail
```

Muestra en vivo las peticiones y errores del Worker desplegado. También
están en el panel: **Workers & Pages** → `una-juego` → **Logs**.

## Cambiar el nombre del juego

- Nombre visible en la interfaz: `packages/client/src/config.ts`
  (y `packages/client/public/manifest.webmanifest` e `index.html`).
- Nombre que reporta el servidor: variable `GAME_NAME` en
  `packages/cloudflare/wrangler.jsonc`.
- Nombre del Worker (la parte `una-juego` de la URL): campo `name` en
  `packages/cloudflare/wrangler.jsonc`. Si lo cambias, se despliega como
  un Worker nuevo con otra URL.

## Verificación tras desplegar

1. Abre tu URL en un celular **fuera** del Wi-Fi de casa.
2. Crea una sala y entra desde otro dispositivo con el link.
3. Juega 3 turnos, cierra y reabre la pestaña: debe recuperar tu mano.
4. Prueba encender un pack y el modo mentiroso en el lobby.
