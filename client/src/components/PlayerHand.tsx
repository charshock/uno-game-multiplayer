import React from 'react'
import type { Player } from '../shared/types'
import { CardComponent } from './CardComponent'
import { colorToTailwind } from '../utils/cardUtils'

interface TopCardProps {
  card: Card
  highlight?: boolean
}

export const TopCard: React.FC<TopCardProps> = ({ card, highlight = false }) => {
  const cls = `rounded-xl border-2 p-2 flex flex-col items-center justify-center min-w-[72px] min-h-[96px] shadow-sm transition-all duration-200 ${colorToTailwind(card.color)} ${
    highlight ? 'outline-4 outline-indigo-500 outline-offset-2 scale-105' : ''
  }`

  return (
    <div className={cls} aria-label={`Carta de descarte: ${card.color} ${card.value}`}>
      <div className="text-xs font-bold uppercase opacity-90">{card.value}</div>
      <div className="mt-1 text-lg">{card.color === 'wild' ? '★' : '●'}</div>
    </div>
  )
}

interface PlayerHandProps {
  player: Player
  isMyTurn: boolean
  onPlayCard: (cardId: string) => void
  selectedCardId: string | null
  onSelectCard: (cardId: string) => void
}

export const PlayerHand: React.FC<PlayerHandProps> = ({
  player,
  isMyTurn,
  onPlayCard,
  selectedCardId,
  onSelectCard,
}) => {
  const turnBorder = isMyTurn ? 'ring-8 ring-indigo-500 ring-offset-2' : ''

  return (
    <div className={`flex flex-col items-center gap-2 ${turnBorder}`}>
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 mb-1 w-full">
        <span className={player.isCreator ? 'text-indigo-600 font-bold' : 'text-slate-500'}>{player.username}</span>
        {player.isCreator && <span className="text-xs bg-indigo-100 text-indigo-700 rounded-full px-2">creador</span>}
        {hasUno(player) && !player.hasUnoDeclared && (
          <span className="text-xs bg-red-100 text-red-700 rounded px-2 py-0.5 font-bold animate-pulse">UNO!</span>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-2 overflow-x-auto pb-2 max-w-full">
        {player.hand.map((card) => (
          <CardComponent
            key={card.id}
            card={card}
            selected={selectedCardId === card.id}
            playable={isMyTurn}
            highlightTurn={isMyTurn}
            onClick={() => {
              onSelectCard(card.id)
              if (isMyTurn) onPlayCard(card.id)
            }}
          />
        ))}
        {player.hand.length === 0 && <div className="text-xs text-slate-400 italic">Sin cartas</div>}
      </div>
      <div className="text-xs text-slate-500">{player.hand.length} carta{player.hand.length !== 1 ? 's' : ''}</div>
    </div>
  )
}

const hasUno = (p: Player) => p.hand.length === 1
