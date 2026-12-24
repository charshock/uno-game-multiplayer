import React from 'react'
import type { CardColor, CardValue, Player } from '../../shared/types'
import { DeckPile } from './DeckPile'
import { TopCard } from './TopCard'
import { PlayerHand } from './PlayerHand'
import { colorToTailwind, valueLabel } from '../utils/cardUtils'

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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
        <div className="rounded-2xl bg-white shadow-xl border border-slate-200 p-10 text-center max-w-md w-full">
          <div className="text-6xl mb-4">🏆</div>
          <h2 className="text-3xl font-bold text-slate-900 mb-2">¡Partida terminada!</h2>
          <p className="text-slate-600 mb-6">
            Ganador:{' '}
            <span className="font-bold text-indigo-600">{winner?.username || 'Jugador'}</span>
          </p>
          <button
            onClick={onNextTurn}
            className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-white font-semibold hover:bg-indigo-700"
          >
            Jugar de nuevo
          </button>
        </div>
      </div>
    )
  }

  const turnBorder = isMyTurn ? 'ring-8 ring-indigo-500' : ''

  return (
    <div className={`min-h-screen bg-slate-100 p-4 relative ${turnBorder}`}>
      {/* Resaltado de bordes de pantalla cuando es turno del usuario */}
      {isMyTurn && (
        <div className="absolute inset-0 border-8 border-indigo-500 rounded-full pointer-events-none z-0" />
      )}

      <div className="relative z-10 max-w-4xl mx-auto">
        {/* Encabezado: dirección de juego y turno */}
        <div className="flex justify-between items-end mb-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">UNO</h1>
            <p className="text-slate-600">
              Turno de:{' '}
              <span className={`font-bold ${currentPlayerId === myPlayerId ? 'text-indigo-600' : 'text-slate-700'}`}>
                {currentPlayer?.username || '—'}
              </span>
              {currentPlayerId === myPlayerId && <span className="ml-2 text-xs bg-indigo-100 text-indigo-700 rounded px-2 py-0.5">Tu turno</span>}
            </p>
            {drawPenalty > 0 && (
              <p className="text-sm text-red-600 font-semibold mt-1">⚠️ Robá {drawPenalty} carta{drawPenalty !== 1 ? 's' : ''} por penalidad</p>
            )}
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400 uppercase tracking-wider">Dirección</div>
            <div className="text-lg font-mono text-slate-700">↻</div>
          </div>
        </div>

        {/* Última acción */}
        {lastAction && (
          <div className="mb-6 text-sm text-slate-500 italic">
            {lastAction.action === 'play' && 'Carta jugada'}
            {lastAction.action === 'draw' && 'Carta robada'}
            {lastAction.action === 'uno' && 'UNO declarado'}
            {lastAction.action === 'penalty' && 'Penalidad de UNO'}
          </div>
        )}

        {/* Área de juego */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Jugadores (rivales arriba, yo abajo) */}
          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-4 justify-between items-center">
            {players
              .filter((p) => p.playerId !== myPlayerId)
              .map((p) => (
                <PlayerHand
                  key={p.playerId}
                  player={p}
                  isMyTurn={false}
                  onPlayCard={() => {}}
                  selectedCardId={null}
                  onSelectCard={() => {}}
                />
              ))}
            {players.filter((p) => p.playerId === myPlayerId).map((p) => (
              <PlayerHand
                key={p.playerId}
                player={p}
                isMyTurn={isMyTurn}
                onPlayCard={onPlayCard}
                selectedCardId={selectedCardId}
                onSelectCard={onSelectCard}
              />
            ))}
          </div>

          {/* Centro: mazo y descarte */}
          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-8 items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <DeckPile count={deckCount} label="Mazo" onClick={onDrawCard} highlight={isMyTurn} />
            </div>
            <div className="flex flex-col items-center gap-4">
              <TopCard card={topCard} highlight={true} />
              <div className="text-xs text-slate-500 mt-1">Descarte</div>
            </div>
          </div>

          {/* Acciones del turno */}
          <div className="lg:col-span-12 flex flex-col lg:flex-row gap-4 justify-center items-end">
            {isMyTurn && drawPenalty === 0 && (
              <>
                <button
                  onClick={onDeclareUno}
                  disabled={!hasUnoButton}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-5 py-3 text-amber-800 font-semibold hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  ¡UNO!
                </button>
                <button
                  onClick={onDrawCard}
                  className="rounded-lg bg-slate-200 px-5 py-3 text-slate-800 font-semibold hover:bg-slate-300 transition-all"
                >
                  Robar carta
                </button>
              </>
            )}
            {!isMyTurn && (
              <div className="rounded-lg bg-slate-200 px-5 py-3 text-slate-500 font-semibold">Esperando turno...</div>
            )}
          </div>

          {/* Selector de color para wild */}
          {showColorPicker && chosenColor === undefined && (
            <div className="lg:col-span-12 flex flex-col items-center gap-3 mt-4">
              <p className="text-sm font-semibold text-slate-700">Elegí un color:</p>
              <div className="flex gap-3">
                {COLOR_CHIPS.map((c) => (
                  <button
                    key={c}
                    onClick={() => onChooseColor(c)}
                    className={`w-12 h-12 rounded-full border-2 ${colorToTailwind(c)} focus:outline-none transition-all hover:scale-110`}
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
