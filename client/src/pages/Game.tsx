import React, { useState, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useUnoGame } from '../hooks/useUnoGame'
import { GameBoard } from '../components/GameBoard'
import { LaughReaction } from '../components/LaughReaction'

export default function Game() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const roomFromUrl = searchParams.get('room') || ''
  const mode = searchParams.get('mode') || 'room'
  const name = searchParams.get('name') || 'Jugador'
  const isHost = searchParams.get('host') === 'true'
  const playerIdFromUrl = searchParams.get('playerId')

  const [myPlayerId] = useState(() => playerIdFromUrl || `p-${Math.random().toString(36).slice(2, 9)}`)
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null)
  const [showColorPicker, setShowColorPicker] = useState(false)

  // Jugador inicial: solo yo. El servidor completa el resto al unirse.
  const initialPlayers = [
    { playerId: myPlayerId, username: name, isCreator: isHost, hand: [], hasUnoDeclared: false, reaction: 'none' },
  ]

  const {
    room,
    error,
    setError,
    reaction,
    colorToTailwind,
    valueLabel,
    startGame,
    playCard,
    drawCard,
    declareUno,
    chooseColor,
    nextTurn,
    doReaction,
    currentPlayer,
    isMyTurn,
    hasUnoButton,
    fetchState,
  } = useUnoGame(initialPlayers, myPlayerId)

  const gameState = room.gameState
  const me = room.players.find((p) => p.playerId === myPlayerId)
  const isMyTurnBool = isMyTurn(myPlayerId)
  const canPlay = isMyTurnBool && gameState && gameState.drawPenalty === 0

  // Inicia la partida si es vs CPU o si el host la inicia (solo el creador, vía server-side)
  useEffect(() => {
    if (room.status === 'waiting' && (mode === 'cpu' || isHost)) {
      startGame()
    }
  }, [room.status, mode, isHost, startGame])

  const handlePlayCard = useCallback(
    (cardId: string) => {
      if (!canPlay) return
      const card = me?.hand.find((c) => c.id === cardId)
      if (!card) return
      const needsColor = card.color === 'wild'
      if (needsColor) {
        setSelectedCardId(cardId)
        setShowColorPicker(true)
        return
      }
      playCard(myPlayerId, cardId)
      setSelectedCardId(null)
    },
    [canPlay, me, myPlayerId, playCard]
  )

  const handleChooseColor = useCallback(
    (color: string) => {
      if (!selectedCardId || !canPlay) return
      playCard(myPlayerId, selectedCardId, color as any)
      setSelectedCardId(null)
      setShowColorPicker(false)
    },
    [selectedCardId, canPlay, myPlayerId, playCard]
  )

  const handleDrawCard = useCallback(() => {
    if (!isMyTurnBool) return
    drawCard(myPlayerId)
    setSelectedCardId(null)
  }, [isMyTurnBool, drawCard, myPlayerId])

  const handleDeclareUno = useCallback(() => {
    declareUno(myPlayerId)
  }, [declareUno, myPlayerId])

  const playersWithHands = room.players.map((p) => ({
    ...p,
    hand: p.playerId === myPlayerId ? (me?.hand ?? []) : p.hand,
  }))

  return (
    <div className="min-h-screen bg-slate-50 p-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex justify-between items-start mb-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">UNO — Sala {room.roomId}</h1>
            <p className="text-slate-600 text-sm">{mode === 'cpu' ? 'vs CPU' : 'Multijugador'} &bull; {room.players.length} jugadores</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => navigate('/')}
              className="rounded-lg bg-white border border-slate-300 px-4 py-2 text-slate-700 font-semibold hover:bg-slate-50"
            >
              Salir
            </button>
            {isHost && (
              <button
                onClick={nextTurn}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-white font-semibold hover:bg-indigo-700"
                disabled={room.status !== 'playing'}
              >
                Avanzar turno
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {room.status === 'waiting' && (
          <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-8 text-center">
            <p className="text-slate-600 mb-4">Esperando a iniciar la partida...</p>
            <button
              onClick={startGame}
              className="rounded-lg bg-indigo-600 px-6 py-3 text-white font-semibold hover:bg-indigo-700"
              disabled={room.players.length === 0}
            >
              Iniciar juego
            </button>
          </div>
        )}

        {room.status === 'playing' && (
          <GameBoard
            players={playersWithHands}
            currentPlayerId={gameState?.currentPlayerId ?? null}
            topCard={gameState?.topCard ?? { id: 'top-1', color: 'red', value: '0', ownerId: null }}
            deckCount={gameState?.deck.length ?? 0}
            discardCount={gameState?.discardPile.length ?? 0}
            onDrawCard={handleDrawCard}
            onPlayCard={handlePlayCard}
            onChooseColor={handleChooseColor}
            onDeclareUno={handleDeclareUno}
            onNextTurn={nextTurn}
            myPlayerId={myPlayerId}
            selectedCardId={selectedCardId}
            onSelectCard={setSelectedCardId}
            chosenColor={gameState?.topCard.color === 'wild' ? (gameState.topCard.color as any) : undefined}
            showColorPicker={showColorPicker}
            isMyTurn={isMyTurnBool}
            hasUnoButton={hasUnoButton(myPlayerId)}
            winnerId={gameState?.winnerId ?? null}
            drawPenalty={gameState?.drawPenalty ?? 0}
            lastAction={gameState?.lastAction ?? null}
          />
        )}

        <LaughReaction visible={reaction.type === 'laugh'} targetUsername={reaction.targetId} />
      </div>
    </div>
  )
}
