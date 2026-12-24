import React from 'react'
import type { CardColor, CardValue, Player } from '../../shared/types'
import { UnoCard } from './UnoCard'
import { colorToTailwind, valueLabel } from '../utils/cardUtils'

interface TopCardProps {
  card: { color: CardColor; value: CardValue; id: string; ownerId: string | null }
  highlight?: boolean
}

export const TopCard: React.FC<TopCardProps> = ({ card, highlight = false }) => {
  const rotation = highlight ? 3 : -4
  const colorCls = colorToTailwind(card.color)
  const isWild = card.color === 'wild'
  const textColor = card.color === 'yellow' ? '#0A0D12' : '#FFFFFF'

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        className={`uno-card ${colorCls} ${isWild ? 'border-[#0B0D10]' : ''} relative w-[88px] h-[132px] shadow-lg transition-transform duration-150 ${
          highlight ? 'ring-2 ring-[#3B82F6] ring-offset-2' : ''
        }`}
        style={{ transform: `rotate(${rotation}deg)` }}
        disabled
        aria-label={`Carta de descarte ${card.value} de ${card.color}`}
      >
        <div className="absolute top-4 left-5 text-[0.625rem] font-black italic uppercase ${isWild ? 'text-[#0B0D10]' : textColor === '#FFFFFF' ? 'text-white' : 'text-[#0A0D12]'}">
          {card.value}
        </div>
        <div className={`text-xl font-black italic uppercase ${textColor === '#FFFFFF' ? 'text-white' : 'text-[#0A0D12]'}`}>
          {card.value}
        </div>
        <div
          className="absolute bottom-4 right-5 text-[0.625rem] font-black italic uppercase"
          style={{ transform: 'rotate(180deg)' }}
        >
          {card.value}
        </div>
      </button>
      <span className="text-[0.6875rem] font-semibold tracking-widest uppercase text-[#6B7280]">DISCARD</span>
    </div>
  )
}

interface DrawPileProps {
  count: number
  onClick?: () => void
  highlight?: boolean
}

export const DrawPile: React.FC<DrawPileProps> = ({ count, onClick, highlight = false }) => {
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        className={`w-[88px] h-[132px] rounded-10 bg-[#16191E] border border-[rgba(255,255,255,0.08)] shadow-lg cursor-pointer transition-transform duration-150 relative overflow-hidden ${
          highlight ? 'ring-2 ring-[#3B82F6] ring-offset-2' : ''
        }`}
        disabled={!onClick}
        onClick={onClick}
        aria-label={`Mazo con ${count} cartas`}
      >
        <div
          className="absolute inset-0 flex items-center justify-center"
        >
          <div
            className="w-full h-full bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-[rgba(255,255,255,0.03)] via-transparent to-transparent mask-[radial-gradient]"
          />
        </div>
        <div className="absolute bottom-2 left-2 text-[0.625rem] font-black italic uppercase text-white/10">U</div>
        <div className="absolute top-2 right-2 text-[0.625rem] font-black italic uppercase text-white/10">N</div>
        <div className="absolute bottom-2 right-2 text-[0.625rem] font-black italic uppercase text-white/10 rotate-180">O</div>
      </button>
      <span className="text-[0.6875rem] font-semibold tracking-widest uppercase text-[#6B7280]">{count} CARDS</span>
    </div>
  )
}

interface OpponentBadgeProps {
  player: Player
  isMyTurn: boolean
}

export const OpponentBadge: React.FC<OpponentBadgeProps> = ({ player, isMyTurn }) => {
  return (
    <div className="relative flex flex-col items-center">
      <div className="w-24 h-24 rounded-[16px] bg-white shadow-[0_0_24px_rgba(255,255,255,0.18)] flex flex-col items-center justify-center p-2 relative">
        <div
          className={`absolute top-[-3px] right-[-3px] w-2.5 h-2.5 rounded-full ${
            isMyTurn ? 'bg-[#3B82F6] border-2 border-[#0A0D12]' : 'bg-[#D1D5DB] border-2 border-[#0A0D12]'
          }`}
        />
        <span className="text-3xl">{player.username.charAt(0).toUpperCase()}</span>
        <div className="mt-1 flex items-baseline gap-0.5">
          <span className="text-xs font-black text-[#111827] uppercase">{player.username}</span>
          <span className="text-xs font-black text-[#3B82F6]">0</span>
          <span className="text-xs font-medium text-[#6B7280] uppercase">CARDS</span>
        </div>
      </div>
    </div>
  )
}

interface GameTableHeaderProps {
  roomCode: string
  onExit: () => void
  opponent: Player | null
  isMyTurn: boolean
}

export const GameTableHeader: React.FC<GameTableHeaderProps> = ({
  roomCode,
  onExit,
  opponent,
  isMyTurn,
}) => {
  return (
    <div className="relative w-full px-4 py-3 border-b border-[rgba(255,255,255,0.08)] bg-[#0A0D12]/80 backdrop-blur z-10">
      <button
        onClick={onExit}
        className="absolute top-3 right-3 px-3 py-1.5 rounded-full bg-[#16191E] border border-[rgba(255,255,255,0.08)] text-xs font-black italic uppercase text-[#D1D5DB] flex items-center gap-1.5 hover:bg-[#3B82F6]/20 transition-colors"
      >
        <span className="text-xs">↺</span> Salir
      </button>
      <div className="flex flex-col items-center gap-1 pt-1">
        <span className="text-[0.6875rem] font-semibold tracking-widest uppercase text-[#6B7280]">Sala {roomCode}</span>
        {opponent && (
          <OpponentBadge player={opponent} isMyTurn={isMyTurn} />
        )}
      </div>
    </div>
  )
}

interface StatusRowProps {
  activeColor: string | null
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
  const textColor = activeColor === 'yellow' ? '#0A0D12' : '#FFFFFF'

  return (
    <div className="flex justify-between items-center mb-3 px-4">
      <div className="flex items-center gap-1.5">
        <div className="w-3 h-3 rounded-full ${colorCls}"></div>
        <span className="text-xs font-black italic uppercase text-[#D1D5DB]">
          {activeColor ? activeColor.toUpperCase() : 'ESPERANDO'}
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
    <div className="bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[20px] p-4 max-h-[34dvh] overflow-y-auto pb-4">
      <div className="flex flex-wrap justify-center gap-1">
        {cards.map((card, index) => {
          const rotation = index % 3 === 0 ? -4 : index % 3 === 1 ? 3 : 0
          const isSelected = selectedCardId === card.id
          const colorCls = colorToTailwind(card.color)
          const isWild = card.color === 'wild'
          const textColor = card.color === 'yellow' ? '#0A0D12' : '#FFFFFF'

          return (
            <UnoCard
              key={card.id}
              color={card.color as any}
              value={card.value}
              disabled={!isMyTurn}
              onClick={() => {
                onSelectCard(card.id)
                if (isMyTurn) onPlayCard(card.id)
              }}
              rotationDeg={rotation}
              size="md"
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

interface GameTableProps {
  roomCode: string
  opponent: Player | null
  currentPlayerId: string | null
  topCard: { color: CardColor; value: CardValue; id: string; ownerId: string | null } | null
  deckCount: number
  onExit: () => void
  onDrawCard: () => void
  onPlayCard: (cardId: string) => void
  onDeclareUno: () => void
  myPlayerId: string | null
  selectedCardId: string | null
  onSelectCard: (cardId: string) => void
  activeColor: string | null
  isMyTurn: boolean
  hasUnoButton: boolean
  unoDisabled: boolean
  handCards: { id: string; color: CardColor; value: CardValue }[]
  drawPenalty: number
}

export const GameTable: React.FC<GameTableProps> = ({
  roomCode,
  opponent,
  currentPlayerId,
  topCard,
  deckCount,
  onExit,
  onDrawCard,
  onPlayCard,
  onDeclareUno,
  myPlayerId,
  selectedCardId,
  onSelectCard,
  activeColor,
  isMyTurn,
  hasUnoButton,
  unoDisabled,
  handCards,
  drawPenalty,
}) => {
  const me = myPlayerId ? (opponent ? null : { playerId: myPlayerId }) : null

  return (
    <div className="min-h-[100dvh] bg-[#0A0D12] grid grid-rows-[auto_1fr_auto] overflow-hidden">
      {/* Fila 1: Header y oponente */}
      <GameTableHeader
        roomCode={roomCode}
        onExit={onExit}
        opponent={opponent}
        isMyTurn={isMyTurn}
      />

      {/* Fila 2: Mesa central */}
      <div className="flex flex-col items-center justify-center gap-6 px-4 py-4 flex-1 overflow-hidden">
        <div className="flex items-center justify-center gap-4">
          <DrawPile count={deckCount} onClick={onDrawCard} highlight={isMyTurn} />
          {topCard && <TopCard card={topCard} highlight={true} />}
        </div>
      </div>

      {/* Fila 3: Zona del jugador */}
      <div className="px-4 py-2 pb-6 env:[padding-bottom:env(safe-area-inset-bottom)]">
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
      </div>
    </div>
  )
}
