import React from 'react'
import type { CardColor, Player } from '../../shared/types'
import { DeckPile } from './DeckPile'
import { TopCard } from './TopCard'
import { PlayerHand } from './PlayerHand'

interface GameBoardProps {
  players: Player[]
  currentPlayerId: string | null
  topCard: Card
  deckCount: number
  discardCount: number
  onDrawCard: () => void
  onPlayCard: (cardId: string) => void
  onChooseColor: (color: CardColor) => void
  onDeclareUno: () => void
  onNextTurn: () => void
  myPlayerId: string | null
  selectedCardId: string | null
  onSelectCard: (cardId: string) => void
  chosenColor?: CardColor
  showColorPicker?: boolean
  isMyTurn: boolean
  hasUnoButton: boolean
  winnerId: string | null
  drawPenalty: number
  lastAction: { playerId: string; cardId: string; action: string; timestamp: number } | null
}

const COLOR_CHIPS: CardColor[] = ['red', 'yellow', 'green', 'blue']

export const GameBoard: React.FC<GameBoardProps> = ({
  players,
  currentPlayerId,
  topCard,
  deckCount,
  discardCount,
  onDrawCard,
  onPlayCard,
  onChooseColor,
  onDeclareUno,
  onNextTurn,
  myPlayerId,
  selectedCardId,
  onSelectCard,
  chosenColor,
  showColorPicker = false,
  isMyTurn,
  hasUnoButton,
  winnerId,
  drawPenalty,
  lastAction,
}) => {
  const currentPlayer = players.find((p) => p.playerId === currentPlayerId)
  const me = players.find((p) => p.playerId === myPlayerId)

  if (winnerId) {
    const winner = players.find((p) => p.playerId === winnerId)
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0A0D12] p-4">
        <div className="rounded-[24px] bg-[#121519] shadow-xl border border-[rgba(255,255,255,0.08)] p-8 text-center max-w-md w-full font-display text-white">
          <div className="text-6xl mb-4">🏆</div>
          <h2 className="text-3xl font-bold italic uppercase mb-2">Partida terminada</h2>
          <p className="text-[#D1D5DB] mb-6">Ganador: <span className="font-bold text-[#3B82F6]">{winner?.username || 'Jugador'}</span></p>
          <button
            onClick={onNextTurn}
            className="w-full rounded-[12px] bg-[#3B82F6] px-4 py-3 text-white font-bold italic uppercase hover:bg-[#2563eb] transition-colors"
          >
            Jugar de nuevo
          </button>
        </div>
      </div>
    )
  }

  const turnBorder = isMyTurn ? 'ring-8 ring-[#3B82F6]' : ''

  return (
    <div className={`min-h-screen bg-[#0A0D12] p-4 relative ${turnBorder}`}>
      {isMyTurn && (
        <div className="absolute inset-0 border-8 border-[#3B82F6] rounded-full pointer-events-none z-0" />
      )}

      <div className="relative z-10 max-w-4xl mx-auto font-display text-white">
        <div className="flex justify-between items-end mb-6">
          <div>
            <h1 className="text-2xl font-bold italic uppercase">UNO</h1>
            <p className="text-[#D1D5DB]">
              Turno de:{' '}
              <span className={`font-bold italic uppercase ${currentPlayerId === myPlayerId ? 'text-[#3B82F6]' : 'text-[#9CA3AF]'}`}>
                {currentPlayer?.username || '—'}
              </span>
              {currentPlayerId === myPlayerId && <span className="ml-2 text-xs bg-[#1F2229] text-[#3B82F6] rounded px-2 py-0.5 border border-[#3B82F6]/30">Tu turno</span>}
            </p>
            {drawPenalty > 0 && (
              <p className="text-sm text-[#D94848] font-bold italic mt-1">⚠️ Robá {drawPenalty} carta{drawPenalty !== 1 ? 's' : ''} por penalidad</p>
            )}
          </div>
          <div className="text-right">
            <div className="label-xs text-[#6B7280]">Dirección</div>
            <div className="text-lg font-mono text-[#9CA3AF]">↻</div>
          </div>
        </div>

        {lastAction && (
          <div className="mb-6 text-sm text-[#6B7280] italic">
            {lastAction.action === 'play' && 'Carta jugada'}
            {lastAction.action === 'draw' && 'Carta robada'}
            {lastAction.action === 'uno' && 'UNO declarado'}
            {lastAction.action === 'penalty' && 'Penalidad de UNO'}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-4 justify-between items-center">
            {players.filter((p) => p.playerId !== myPlayerId).map((p) => (
              <PlayerHand key={p.playerId} player={p} isMyTurn={false} onPlayCard={() => {}} selectedCardId={null} onSelectCard={() => {}} />
            ))}
            {players.filter((p) => p.playerId === myPlayerId).map((p) => (
              <PlayerHand key={p.playerId} player={p} isMyTurn={isMyTurn} onPlayCard={onPlayCard} selectedCardId={selectedCardId} onSelectCard={onSelectCard} />
            ))}
          </div>

          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-8 items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <DeckPile count={deckCount} label="Mazo" onClick={onDrawCard} highlight={isMyTurn} />
            </div>
            <div className="flex flex-col items-center gap-4">
              <TopCard card={topCard} highlight={true} />
              <span className="label-xs text-[#6B7280]">DESCARTE</span>
            </div>
          </div>

          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-4 justify-center items-end">
            {isMyTurn && drawPenalty === 0 && (
              <>
                <button
                  onClick={onDeclareUno}
                  disabled={!hasUnoButton}
                  className="rounded-[10px] border border-[#D94848]/30 bg-[#D94848]/10 text-[#D94848] px-5 py-2 font-bold italic uppercase hover:bg-[#D94848]/20 disabled:opacity-35 disabled:cursor-not-allowed transition-all"
                >
                  ¡UNO!
                </button>
                <button
                  onClick={onDrawCard}
                  className="rounded-[10px] bg-[#16191E] px-5 py-2 text-[#D1D5DB] font-bold italic uppercase hover:bg-[#1F2229] transition-all"
                >
                  Robar carta
                </button>
              </>
            )}
            {!isMyTurn && (
              <div className="rounded-[10px] bg-[#16191E] px-5 py-2 text-[#6B7280] font-bold italic uppercase">Esperando turno…</div>
            )}
          </div>

          {showColorPicker && chosenColor === undefined && (
            <div className="lg:col-span-12 flex flex-col items-center gap-3 mt-4">
              <p className="label-xs text-[#D1D5DB]">Elegí un color:</p>
              <div className="flex gap-3">
                {COLOR_CHIPS.map((c) => (
                  <button
                    key={c}
                    onClick={() => onChooseColor(c)}
                    className={`w-12 h-12 rounded-full border-2 ${c === 'red' ? 'bg-[#D94848]' : c === 'yellow' ? 'bg-[#EAB308]' : c === 'green' ? 'bg-[#22C55E]' : 'bg-[#3B73E6]'} text-white focus:outline-none transition-all hover:scale-110`}
                    aria-label={`Elegir ${c}`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
