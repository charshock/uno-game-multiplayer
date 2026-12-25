import React, { useState, useCallback, useEffect } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useUnoGame } from '../hooks/useUnoGame'
import { GameTable } from '../components/GameTable'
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

  // Solo el jugador local; el servidor completa el resto al unirse.
  const initialPlayer = {
    playerId: myPlayerId,
    username: name,
    isCreator: isHost,
    hand: [],
    hasUnoDeclared: false,
    reaction: 'none',
  }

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
    roomNotFound,
  } = useUnoGame([initialPlayer], myPlayerId, mode === 'cpu')

  // Guardia defensiva: room puede venir sin players o players no ser un array (modo CPU sin sala previa)
  const safePlayers = room && Array.isArray(room.players) ? room.players : [initialPlayer]
  const safeGameState = room?.gameState ?? null

  const gameState = safeGameState
  const me = safePlayers.find((p) => p.playerId === myPlayerId)
  const isMyTurnBool = isMyTurn(myPlayerId)
  const canPlay = isMyTurnBool && gameState && gameState.drawPenalty === 0

  // Inicia la partida si es vs CPU o si el host la inicia
  useEffect(() => {
    if (room && room.status === 'waiting' && (mode === 'cpu' || isHost)) {
      startGame()
    }
  }, [room, mode, isHost, startGame])

  // Lógica de CPU simple: juega automáticamente cuando le toca
  useEffect(() => {
    if (!room || gameState?.currentPlayerId === myPlayerId || room.status !== 'playing') return
    const timer = setTimeout(() => {
      const rival = safePlayers.find((p) => p.playerId === gameState!.currentPlayerId)
      if (!rival) return
      const rivalHand = Array.isArray(rival.hand) ? rival.hand : []
      const playableCard = rivalHand.find((c) =>
        gameState!.topCard
          ? c.color === gameState!.topCard.color ||
            c.value === gameState!.topCard.value ||
            c.color === 'wild'
          : false
      )
      if (playableCard) {
        playCard(gameState!.currentPlayerId, playableCard.id, playableCard.color === 'wild' ? 'red' : undefined)
      } else {
        drawCard(gameState!.currentPlayerId)
      }
    }, 1500)
    return () => clearTimeout(timer)
  }, [gameState, myPlayerId, room, safePlayers, playCard, drawCard])

  const handlePlayCard = useCallback(
    (cardId: string) => {
      if (!canPlay) return
      const myHand = Array.isArray(me?.hand) ? me.hand : []
      const card = myHand.find((c) => c.id === cardId)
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

  const opponent = safePlayers.find((p) => p.playerId !== myPlayerId)
  const activeColor = gameState?.topCard.color === 'wild' ? (gameState.topCard.color as string) : gameState?.topCard.color ?? null

  // Sala no encontrada en el servidor: pantalla de salida clara.
  if (roomNotFound) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center p-1.5 bg-[#0A0D12]">
        <div className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-4 text-center">
          <h2 className="text-xl font-black italic uppercase text-white mb-2">Sala no disponible</h2>
          <p className="text-xs font-semibold tracking-widest text-[#6B7280] mb-4">
            Esta sala ya no existe. Creá una nueva o uníte a otra.
          </p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => navigate(`/crear-sala?name=${encodeURIComponent(name)}`)}
              className="btn-primary w-full h-12 text-white"
            >
              Crear sala nueva
            </button>
            <button
              onClick={() => navigate(`/unirse?name=${encodeURIComponent(name)}`)}
              className="btn-secondary w-full h-12 text-[#D1D5DB]"
            >
              Unirse a otra sala
            </button>
            <button
              onClick={() => navigate('/')}
              className="btn-secondary w-full h-12 text-[#D1D5DB]"
            >
              Volver al inicio
            </button>
          </div>
        </div>
      </div>
    )
  }

  const playersWithHands = safePlayers.map((p) => ({
    ...p,
    hand: p.playerId === myPlayerId ? (me?.hand ?? []) : p.hand,
  }))

  return (
    <div className="min-h-[100dvh] bg-[#0A0D12]">
      {room && room.status === 'waiting' && (
        <div className="flex flex-col items-center justify-center p-4">
          <div className="bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 text-center">
            <h1 className="text-2xl font-black italic uppercase text-white mb-2">Uno Social</h1>
            <p className="text-xs font-semibold tracking-widest text-[#6B7280] mb-4">
              Esperando a iniciar la partida...
            </p>
            <button
              onClick={startGame}
              disabled={safePlayers.length === 0}
              className="w-full h-12 bg-[#3B82F6] rounded-12 font-black italic uppercase text-white disabled:opacity-40 disabled:cursor-not-allowed hover:filter-[brightness(1.1)] transition-all"
            >
              Iniciar juego
            </button>
          </div>
        </div>
      )}

      {room && room.status === 'playing' && (
        <GameTable
          roomCode={room.roomId}
          opponent={opponent ?? null}
          currentPlayerId={gameState?.currentPlayerId ?? null}
          topCard={gameState?.topCard ?? { id: 'top-1', color: 'red', value: '0', ownerId: null }}
          deckCount={gameState?.deck.length ?? 0}
          onExit={() => navigate('/')}
          onDrawCard={handleDrawCard}
          onPlayCard={handlePlayCard}
          onDeclareUno={handleDeclareUno}
          myPlayerId={myPlayerId}
          selectedCardId={selectedCardId}
          onSelectCard={setSelectedCardId}
          activeColor={activeColor}
          isMyTurn={isMyTurnBool}
          hasUnoButton={hasUnoButton(myPlayerId)}
          unoDisabled={!hasUnoButton(myPlayerId)}
          handCards={me?.hand ?? []}
          drawPenalty={gameState?.drawPenalty ?? 0}
        />
      )}

      {error && (
        <div className="fixed top-4 left-4 right-4 flex justify-center z-50">
          <div className="bg-[#D94848]/10 border border-[#D94848]/30 text-[#D94848] text-xs font-semibold uppercase px-3 py-2 rounded-lg">
            {error}
          </div>
        </div>
      )}

      <LaughReaction visible={reaction.type === 'laugh'} targetUsername={reaction.targetId} />
    </div>
  )
}
