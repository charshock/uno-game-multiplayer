import React from 'react'
import type { CardColor, CardValue, GameDirection, Player } from '../../shared/types'
import { UnoCard, UnoCardColor } from './UnoCard'
import { colorToTailwind, cardSymbol } from '../utils/cardUtils'

const COLOR_NAMES: Record<CardColor, string> = {
  red: 'Rojo', yellow: 'Amarillo', green: 'Verde', blue: 'Azul', wild: 'Cualquier color',
}

/* ------------------------------------------------------------------ */
/* Jugador remoto compacto (móvil): avatar, nombre corto, badge cartas */
/* ------------------------------------------------------------------ */

interface RemotePlayerCardProps {
  player: Player
  isMyTurn: boolean
}

export const RemotePlayerCard: React.FC<RemotePlayerCardProps> = ({
  player,
  isMyTurn,
}) => {
  const handCount = player.handSize ?? 0
  const isUno = handCount === 1 && !player.hasUnoDeclared
  const initial = (player.username.charAt(0) || 'U').toUpperCase()
  const shortName = player.username.length > 8
    ? `${player.username.slice(0, 8)}…`
    : player.username

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-10 h-10 rounded-full bg-[#16191E] border border-[rgba(255,255,255,0.08)] flex items-center justify-center">
        <span className="text-[0.7rem] font-black italic uppercase">{initial}</span>
        {isMyTurn && (
          <div className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#3B82F6] border-2 border-[#0A0D12]" />
        )}
        {isUno && (
          <div className="absolute top-0 right-0 w-2.5 h-2.5 rounded-full bg-[#D94848] border-2 border-[#0A0D12] animate-pulse" />
        )}
      </div>
      <span className="text-[0.55rem] font-semibold italic uppercase text-[#9CA3AF] truncate w-10 leading-tight" title={player.username}>
        {shortName}
      </span>
      <span className="text-[0.6rem] font-black text-[#3B82F6]">{handCount}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Cabecera de mesa: código de sala, salir y jugadores remotos        */
/* ------------------------------------------------------------------ */

interface GameTableHeaderProps {
  roomCode: string
  onExit: () => void
  remotePlayers: Player[]
  currentPlayerId: string | null
  myPlayerId: string | null
}

export const GameTableHeader: React.FC<GameTableHeaderProps> = ({
  roomCode,
  onExit,
  remotePlayers,
  currentPlayerId,
  myPlayerId,
}) => {
  return (
    <div className="relative w-full px-3 py-2 border-b border-[rgba(255,255,255,0.08)] bg-[#0A0D12]/80 backdrop-blur z-10">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={onExit}
          className="px-2.5 py-1 rounded-full bg-[#16191E] border border-[rgba(255,255,255,0.08)] text-[0.6rem] font-black italic uppercase text-[#D1D5DB] flex items-center gap-1 hover:bg-[#3B82F6]/20 transition-colors"
        >
          <span>↺</span> Salir
        </button>
        <span className="text-[0.6rem] font-semibold tracking-widest uppercase text-[#6B7280]">
          Sala {roomCode}
        </span>
        <div className="flex gap-1 overflow-x-auto pb-0.5">
          {remotePlayers.map((p) => (
            <RemotePlayerCard
              key={p.playerId}
              player={p}
              isMyTurn={p.playerId === currentPlayerId}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Indicador de sentido del turno (flecha circular)                   */
/* ------------------------------------------------------------------ */

interface DirectionIndicatorProps {
  direction: GameDirection
}

export const DirectionIndicator: React.FC<DirectionIndicatorProps> = ({ direction }) => {
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-[0.55rem] font-semibold tracking-widest uppercase text-[#6B7280]">
        Sentido
      </span>
      <div className="w-6 h-6 rounded-full bg-[#16191E] border border-[rgba(255,255,255,0.08)] flex items-center justify-center">
        <span className="text-[0.7rem] font-black">
          {direction === 'clockwise' ? '↻' : '↺'}
        </span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Mazo para robar: limpio, minimalista, marca de agua discreta       */
/* ------------------------------------------------------------------ */

interface DrawPileProps {
  count: number
  onClick?: () => void
  highlight?: boolean
}

export const DrawPile: React.FC<DrawPileProps> = ({ count, onClick, highlight = false }) => {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        className={`w-[72px] h-[96px] rounded-8 bg-[#16191E] border border-[rgba(255,255,255,0.08)] shadow-lg cursor-pointer transition-transform duration-150 relative overflow-hidden ${
          highlight ? 'ring-2 ring-[#3B82F6] ring-offset-1' : ''
        }`}
        disabled={!onClick}
        onClick={onClick}
        aria-label={`Mazo con ${count} cartas`}
      >
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-7 h-7 rounded-full bg-white/5" />
        </div>
        <div className="absolute bottom-1 right-1 text-[0.5rem] font-black italic text-white/15">
          U
        </div>
      </button>
      <span className="text-[0.6rem] font-semibold tracking-widest uppercase text-[#6B7280]">
        {count} CARTAS
      </span>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Fila de estado: círculo de color activo y botón ¡UNO!              */
/* ------------------------------------------------------------------ */

interface StatusRowProps {
  activeColor: CardColor | null
  onDeclareUno: () => void
  hasUnoButton: boolean
  unoDisabled: boolean
}

export const StatusRow: React.FC<StatusRowProps> = ({
  activeColor,
  onDeclareUno,
  hasUnoButton,
  unoDisabled,
}) => {
  const colorCls = activeColor ? colorToTailwind(activeColor as any) : 'bg-[#16191E]'
  const colorName = activeColor ? COLOR_NAMES[activeColor] : 'Esperando'

  return (
    <div className="flex items-center justify-between gap-3 px-3 mb-2">
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-full border border-white/20 shadow-lg {colorCls}"></div>
        <span className="text-[0.6rem] font-black italic uppercase text-[#D1D5DB]">
          {colorName}
        </span>
      </div>
      <button
        onClick={onDeclareUno}
        disabled={unoDisabled}
        className={`px-3 py-1.5 rounded-10 text-xs font-black italic uppercase transition-all ${
          unoDisabled
            ? 'opacity-35 bg-[#0B0D10] text-[#6B7280] cursor-not-allowed border border-transparent'
            : hasUnoButton
            ? 'bg-[#3B82F6] text-white shadow-[0_0_16px_rgba(59,130,246,0.4)]'
            : 'bg-[#16191E] border border-[rgba(255,255,255,0.08)] text-[#D1D5DB]'
        }`}
      >
        ¡UNO!
      </button>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Bandeja de mano: proporción 2/3, sin aplastarse, scroll horizontal */
/* ------------------------------------------------------------------ */

interface HandTrayProps {
  cards: { id: string; color: CardColor; value: CardValue }[]
  isMyTurn: boolean
  selectedCardId: string | null
  onPlayCard: (cardId: string) => void
  onSelectCard: (cardId: string) => void
}

export const HandTray: React.FC<HandTrayProps> = ({
  cards,
  isMyTurn,
  selectedCardId,
  onPlayCard,
  onSelectCard,
}) => {
  return (
    <div className="bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[20px] p-3 max-h-[34dvh] overflow-y-auto pb-4">
      <div className="flex gap-1 overflow-x-auto pb-2 max-w-full scrollbar-hide">
        {cards.map((card, index) => {
          const rotation = index % 3 === 0 ? -4 : index % 3 === 1 ? 3 : 0
          const isSelected = selectedCardId === card.id
          const isWild = card.color === 'wild'
          const colorCls = colorToTailwind(card.color as CardColor)
          return (
            <UnoCard
              key={card.id}
              color={card.color as UnoCardColor}
              value={card.value}
              disabled={!isMyTurn}
              onClick={() => {
                onSelectCard(card.id)
                if (isMyTurn) onPlayCard(card.id)
              }}
              rotationDeg={rotation}
              size="md"
              className="w-[52px] sm:w-[64px] shrink-0"
            />
          )
        })}
        {cards.length === 0 && (
          <div className="text-xs font-medium text-[#6B7280] uppercase italic">Sin cartas</div>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Mesa principal                                                     */
/* ------------------------------------------------------------------ */

interface GameTableProps {
  roomCode: string
  remotePlayers: Player[]
  currentPlayerId: string | null
  direction: GameDirection
  topCard: { color: CardColor; value: CardValue; id: string; ownerId: string | null } | null
  deckCount: number
  onExit: () => void
  onDrawCard: () => void
  onPlayCard: (cardId: string) => void
  onDeclareUno: () => void
  onPassTurn: () => void
  myPlayerId: string | null
  selectedCardId: string | null
  onSelectCard: (cardId: string) => void
  activeColor: CardColor | null
  isMyTurn: boolean
  hasUnoButton: boolean
  unoDisabled: boolean
  handCards: { id: string; color: CardColor; value: CardValue }[]
  drawPenalty: number
  hasPlayableCard: boolean
  drewThisTurn: boolean
  canDraw: boolean
  canPassTurn: boolean
}

export const GameTable: React.FC<GameTableProps> = ({
  roomCode,
  remotePlayers,
  currentPlayerId,
  direction,
  topCard,
  deckCount,
  onExit,
  onDrawCard,
  onPlayCard,
  onDeclareUno,
  onPassTurn,
  myPlayerId,
  selectedCardId,
  onSelectCard,
  activeColor,
  isMyTurn,
  hasUnoButton,
  unoDisabled,
  handCards,
  drawPenalty,
  hasPlayableCard,
  drewThisTurn,
  canDraw,
  canPassTurn,
}) => {
  const meTurn = isMyTurn && currentPlayerId === myPlayerId

  const colorCls = activeColor ? colorToTailwind(activeColor as any) : 'bg-[#16191E]'
  const textColor = activeColor === 'yellow' ? '#0A0D12' : '#FFFFFF'
  const topSymbol = topCard ? cardSymbol(topCard.value) : '—'

  return (
    <div className="min-h-[100dvh] bg-[#0A0D12] grid grid-rows-[auto_1fr_auto] overflow-hidden">
      {/* Fila 1: Cabecera y jugadores remotos */}
      <GameTableHeader
        roomCode={roomCode}
        onExit={onExit}
        remotePlayers={remotePlayers}
        currentPlayerId={currentPlayerId}
        myPlayerId={myPlayerId}
      />

      {/* Fila 2: Mesa central */}
      <div className="flex flex-col items-center justify-center gap-5 px-3 py-3 flex-1 overflow-hidden">
        <div className="flex items-center justify-center gap-5">
          <DrawPile count={deckCount} onClick={onDrawCard} highlight={canDraw} />
          <DirectionIndicator direction={direction} />
          {topCard && (
            <div className="flex flex-col items-center gap-1">
              <div className="relative">
                <UnoCard
                  color={topCard.color as UnoCardColor}
                  value={topCard.value}
                  size="md"
                  disabled
                  rotationDeg={3}
                  className="ring-2 ring-[#3B82F6] ring-offset-1 shadow-lg z-10"
                />
                {/* Pista sutil: las cartas se juegan arriba de esta pila */}
                <div className="absolute -top-2 left-1/2 -translate-x-1/2 w-6 h-1 bg-white/10 rounded-full" />
              </div>
              <div className={`w-4 h-4 rounded-full border border-white/20 shadow-lg ${colorCls}`}></div>
              <span className={`text-[0.55rem] font-black italic uppercase ${textColor === '#FFFFFF' ? 'text-white' : 'text-[#0A0D12]'}`}>
                {topSymbol}
              </span>
              <span className="text-[0.55rem] font-semibold tracking-widest uppercase text-[#6B7280]">
                Carta en juego
              </span>
              <span className="text-[0.45rem] font-medium tracking-widest uppercase text-[#6B7280]/60">
                Toca tu carta para jugarla aquí
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Fila 3: Zona del jugador */}
      <div className="px-3 py-2 pb-6 env:[padding-bottom:env(safe-area-inset-bottom)]">
        <StatusRow
          activeColor={activeColor}
          onDeclareUno={onDeclareUno}
          hasUnoButton={hasUnoButton}
          unoDisabled={unoDisabled}
        />
        <HandTray
          cards={handCards}
          isMyTurn={isMyTurn}
          selectedCardId={selectedCardId}
          onPlayCard={onPlayCard}
          onSelectCard={onSelectCard}
        />
        {drawPenalty > 0 && (
          <p className="mt-3 text-xs font-black italic uppercase text-[#D94848] text-center">
            Robá {drawPenalty} carta{drawPenalty !== 1 ? 's' : ''}
          </p>
        )}
        {isMyTurn && canDraw && (
          <button
            onClick={onDrawCard}
            className="w-full h-10 bg-[#16191E] border border-[rgba(255,255,255,0.08)] rounded-10 text-[#D1D5DB] font-black italic uppercase text-xs hover:bg-[#1F2229] transition-colors"
          >
            Robar carta
          </button>
        )}
        {canPassTurn && (
          <button
            onClick={onPassTurn}
            className="w-full h-10 bg-[#16191E] border border-[rgba(255,255,255,0.08)] rounded-10 text-[#D1D5DB] font-black italic uppercase text-xs hover:bg-[#1F2229] transition-colors"
          >
            Pasar turno
          </button>
        )}
        {!isMyTurn && drawPenalty === 0 && !canDraw && !canPassTurn && (
          <p className="mt-3 text-xs font-semibold italic uppercase text-[#6B7280] text-center">
            Esperando turno…
          </p>
        )}
      </div>
    </div>
  )
}
