import React from 'react'
import { UnoCard } from '../components/UnoCard'
import { UnoButton } from '../components/UnoButton'
import { playSound } from '../utils/sound'

export interface GameTableViewProps {
  deckCount: number
  topCard: { color: string; value: string }
  onDrawCard: () => void
  onPlayCard: (cardId: string) => void
  onDeclareUno: () => void
  hand: { id: string; color: string; value: string }[]
  isMyTurn: boolean
  hasUnoButton: boolean
  activeColor: string
  onExit: () => void
}

export const GameTableView: React.FC<GameTableViewProps> = ({
  deckCount,
  topCard,
  onDrawCard,
  onPlayCard,
  onDeclareUno,
  hand,
  isMyTurn,
  hasUnoButton,
  activeColor,
  onExit,
}) => {
  const handRotations = hand.map((_, i) => (i % 2 === 0 ? -4 : 3))

  return (
    <div className="h-[100dvh] bg-[var(--bg-canvas)] grid grid-rows-[auto_1fr_auto] overflow-hidden font-display text-white">
      {/* Fila 1 — Header y oponente */}
      <div className="p-4 border-b border-[rgba(255,255,255,0.08)] flex justify-between items-start">
        <button
          onClick={onExit}
          className="bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-full px-3 py-1.5 label-xs text-[#D1D5DB] hover:bg-[#1F2229] transition-colors"
        >
          Salir
        </button>
        <div className="flex flex-col items-center">
          <div className="relative w-24 h-24 bg-white rounded-[16px] shadow-[0_0_24px_rgba(255,255,255,0.18)] flex items-center justify-center">
            <span className="text-4xl">👤</span>
            <div className="absolute -top-1 -right-1 w-3 h-3 bg-[#3B82F6] border border-[#121519] rounded-full" />
          </div>
          <div className="mt-2 text-xs font-bold italic uppercase text-[#111827]">Oponente</div>
          <div className="label-xs text-[#6B7280]">3 CARDS</div>
        </div>
      </div>

      {/* Fila 2 — Mesa central */}
      <div className="flex flex-col items-center justify-center gap-4 px-4">
        <div className="flex items-center gap-6">
          {/* Mazo */}
          <div className="flex flex-col items-center gap-1">
            <div className="relative aspect-[2/3] w-[88px] h-[132px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[10px] flex items-center justify-center overflow-hidden">
              <div className="absolute inset-0 opacity-5 bg-[radial-gradient(circle,_rgba(255,255,255,0.02)_0%_,transparent_70%)]" />
              <span className="label-xs text-[#6B7280] rotate-[-15deg]">?</span>
            </div>
            <span className="label-xs text-[#D1D5DB]">{deckCount} CARDS</span>
          </div>
          {/* Descarte */}
          <div className="flex flex-col items-center gap-1">
            <UnoCard
              color={topCard.color as 'red' | 'blue' | 'yellow' | 'green' | 'black'}
              value={topCard.value}
              rotationDeg={0}
              size="md"
            />
            <span className="label-xs text-[#D1D5DB]">DISCARD</span>
          </div>
        </div>
      </div>

      {/* Fila 3 — Zona del jugador */}
      <div className="p-4 pb-6">
        {/* StatusRow */}
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-2">
            <span className={`w-3 h-3 rounded-full ${activeColor === 'red' ? 'bg-[#D94848]' : activeColor === 'blue' ? 'bg-[#3B73E6]' : activeColor === 'yellow' ? 'bg-[#EAB308]' : activeColor === 'green' ? 'bg-[#22C55E]' : 'bg-[#0B0D10]'}`} />
            <span className="label-xs text-white uppercase">{activeColor.toUpperCase()}</span>
          </div>
          <UnoButton
            variant="secondary"
            onClick={onDeclareUno}
            disabled={!hasUnoButton}
            className="h-[36px] px-4 rounded-[10px] text-xs font-bold italic uppercase"
          >
            ¡UNO!
          </UnoButton>
        </div>

        {/* HandTray */}
        <div className="bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[20px] p-4 max-h-[34dvh] overflow-y-auto pb-4">
          <div className="flex flex-wrap justify-center gap-1">
            {hand.map((card, i) => (
              <UnoCard
                key={card.id}
                color={card.color as 'red' | 'blue' | 'yellow' | 'green' | 'black'}
                value={card.value}
                rotationDeg={handRotations[i]}
                size="md"
                disabled={!isMyTurn}
                onClick={() => {
                  playSound('click')
                  onPlayCard(card.id)
                }}
              />
            ))}
            {hand.length === 0 && <span className="label-xs text-[#6B7280]">Sin cartas</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
