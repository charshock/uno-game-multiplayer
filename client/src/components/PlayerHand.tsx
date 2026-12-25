import React from 'react'
import type { Player } from '../shared/types'
import { UnoCard } from './UnoCard'
import { playSound } from '../utils/sound'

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
  const turnRing = isMyTurn ? 'ring-4 ring-[#3B82F6] ring-offset-2 rounded-[20px] p-2' : ''
  // El servidor solo envía handSize para jugadores remotos; la mano completa
  // (hand) solo llega para el jugador local vía myHand.
  const hand = player.hand ?? []
  const handCount = player.handSize ?? hand.length
  const rotations = hand.map((_, i) => (i % 2 === 0 ? -4 : 3))

  return (
    <div className={`flex flex-col items-center gap-2 ${turnRing}`}>
      <div className="flex items-center gap-2 text-sm font-bold italic uppercase text-[#D1D5DB] w-full">
        <span className={player.isCreator ? 'text-[#3B82F6]' : 'text-[#6B7280]'}>
          {player.username}
        </span>
        {player.isCreator && <span className="label-xs bg-[#1F2229] text-[#3B82F6] rounded-full px-2 py-0.5 border border-[#3B82F6]/30">creador</span>}
        {handCount === 1 && !player.hasUnoDeclared && (
          <span className="label-xs bg-[#D94848]/10 text-[#D94848] rounded px-2 py-0.5 border border-[#D94848]/30 animate-pulse">UNO!</span>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-1 overflow-x-auto pb-2 max-w-full">
        {hand.map((card, i) => (
          <UnoCard
            key={card.id}
            color={card.color as 'red' | 'blue' | 'yellow' | 'green' | 'black'}
            value={card.value}
            rotationDeg={rotations[i]}
            size="md"
            disabled={!isMyTurn}
            onClick={() => {
              playSound('click')
              onSelectCard(card.id)
              if (isMyTurn) onPlayCard(card.id)
            }}
          />
        ))}
        {!player.hand && handCount > 0 && (
          <>
            {[...Array(handCount)].map((_, i) => (
              <UnoCard
                key={`placeholder-${i}`}
                color="red"
                value="0"
                rotationDeg={i % 2 === 0 ? -4 : 3}
                size="md"
                disabled
              />
            ))}
          </>
        )}
        {handCount === 0 && <span className="label-xs text-[#6B7280] italic">Sin cartas</span>}
      </div>
      <div className="label-xs text-[#6B7280]">
        {handCount} carta{handCount !== 1 ? 's' : ''}
      </div>
    </div>
  )
}
