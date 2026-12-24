1. Design Tokens (CSS Variables / Tailwind)
CSS
:root {
  /* Superficies y fondos */
  --bg-canvas: #0A0D12;
  --bg-surface: #121519;        /* Card principal del lobby y bandeja de mano */
  --bg-surface-alt: #16191E;    /* Botones secundarios y bloques anidados */
  --bg-input: #090B0E;

  /* Bordes */
  --border-subtle: rgba(255, 255, 255, 0.08);
  --border-card: #FFFFFF;       /* Borde grueso de cartas activas (2px–3px) */

  /* Texto */
  --text-primary: #FFFFFF;
  --text-secondary: #D1D5DB;
  --text-muted: #6B7280;

  /* Acentos y estados */
  --accent-blue: #3B82F6;       /* Botón primario y branding */
  --accent-cyan-grad: linear-gradient(135deg, #22D3EE 0%, #3B82F6 100%);
  --color-uno-red: #D94848;
  --color-uno-blue: #3B73E6;
  --color-uno-yellow: #EAB308;
  --color-uno-black: #0B0D10;   /* Comodín */
}
Tipografía: font-family: Inter, system-ui, sans-serif;

Títulos, botones y caracteres de cartas: font-weight: 800; font-style: italic; text-transform: uppercase;

Etiquetas y metadatos: font-size: 0.6875rem; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase;

Radios y elevación: Cards contenedoras border-radius: 20px–24px; inputs/botones 12px; cartas 10px–12px; píldoras/switches 9999px.

2. Estructura del Layout y Componentes
Vista A: Lobby / Menú Principal (LobbyView)
Contenedor raíz: min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1.5rem; sobre var(--bg-canvas) con un radial-gradient azulado sutil en la parte superior.

Header (BrandLogo):

Ícono 32px × 32px, border-radius: 8px, background: var(--accent-cyan-grad), transform: rotate(12deg).

Wordmark en flex horizontal (gap: 0.5rem), primer segmento en #FFFFFF, segundo en var(--accent-blue).

Subtítulo centrado debajo en var(--text-muted) con tracking-widest.

Card principal (LobbyCard):

width: 100%; max-width: 380px; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: 24px; padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem;

Componentes internos:

PlayerNameInput: <label> superior + <input> con background: var(--bg-input), height: 48px, border: 1px solid var(--border-subtle), padding: 0 1rem.

ModeToggleCard: fila flex (justify-content: space-between; align-items: center) con ícono cuadrado a la izquierda, bloque de texto (título + descripción corta) en el centro y <button role="switch" aria-checked={dirtyMode}> tipo píldora (44px × 24px, thumb blanco de 18px que se desplaza con transform: translateX).

ActionGroup: pila vertical (gap: 0.75rem), botones width: 100%; height: 48px; border-radius: 12px;. El primario usa var(--accent-blue) sólido; los dos secundarios usan var(--bg-surface-alt) con 1px solid var(--border-subtle).

Vista B: Mesa de Juego (GameTableView)
Contenedor raíz: height: 100dvh; display: grid; grid-template-rows: auto 1fr auto; overflow: hidden; (evita desbordamientos en móvil).

Fila 1 — Header y Oponente (OpponentBar):

position: relative; padding: 1rem; border-bottom: 1px solid var(--border-subtle);

Botón ExitButton posicionado en top: 0.75rem; right: 1rem; (píldora oscura, borde sutil, ícono RotateCcw + label).

OpponentBadge: card cuadrada centrada (~96px × 96px), #FFFFFF, border-radius: 16px, box-shadow: 0 0 24px rgba(255,255,255,0.18). Incluye:

Indicador de conexión/turno: punto circular de 10px en esquina superior derecha (top: -3px; right: -3px), fondo azul y borde gris.

Avatar (emoji grande ~2rem), nombre (font-weight: 700; color: #111827) y contador (number en azul + CARDS en gris).

Fila 2 — Mesa Central (TableCenter):

display: flex; align-items: center; justify-content: center; gap: 1.5rem;

Mazo (DrawPile): Aspect ratio 2:3 (~88px × 132px), fondo oscuro con patrón radial-gradient punteado sutil, borde fino y texto diagonal translúcido (opacity: 0.08). Etiqueta inferior: {deckCount} CARDS.

Descarte (DiscardPile): Mismo tamaño y ratio; renderiza el componente <UnoCard/> activo. Etiqueta inferior: DISCARD.

Fila 3 — Zona del Jugador (PlayerFooter):

padding: 0 1rem env(safe-area-inset-bottom, 0.75rem);

Barra de estado (StatusRow): display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;

Izquierda: ActiveColorIndicator (dot circular 12px del color en juego + nombre del color en mayúsculas).

Derecha: UnoButton (height: 36px; padding: 0 1rem; border-radius: 10px). En estado disabled, usa opacity: 0.35, fondo oscuro y cursor: not-allowed; al habilitarse (hand.length <= 2), resalta en color de acento.

Bandeja de mano (HandTray): Contenedor oscuro (var(--bg-surface), border: 1px solid var(--border-subtle), border-radius: 20px, padding: 1rem).

Layout de cartas: display: flex; flex-wrap: wrap; justify-content: center; gap: 0.35rem; con ligera rotación alternada (rotate(-4deg) / rotate(3deg) / etc.) aplicada por índice.

Regla de responsive crítica: Añadir max-height: 34dvh; overflow-y: auto; padding-bottom: 1rem; para que cuando haya ≥7 cartas no se recorte la fila inferior en el borde de la pantalla móvil.

3. Componente Reutilizable <UnoCard/>
TypeScript
interface UnoCardProps {
  color: 'red' | 'blue' | 'yellow' | 'green' | 'black';
  value: string;          // '0'-'9', 'S' (Skip), 'D' (Draw 2), 'R' (Reverse), 'W' (Wild)
  disabled?: boolean;
  onClick?: () => void;
  rotationDeg?: number;
  size?: 'sm' | 'md';
}
Geometría: aspect-ratio: 2 / 3, border: 2.5px solid #FFFFFF, border-radius: 10px, position: relative, user-select: none.

Elementos internos:

Centro: value en blanco, font-weight: 800, font-style: italic, tamaño ~1.6rem (md) o ~1.25rem (sm).

Esquina superior izquierda: value en 0.625rem, top: 4px; left: 5px.

Esquina inferior derecha: value en 0.625rem, bottom: 4px; right: 5px; transform: rotate(180deg).

Interacción: Al pasar o tocar una carta jugable, aplicar transform: translateY(-8px) rotate(0deg); transition: transform 150ms ease;.