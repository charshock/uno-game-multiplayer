import React, { useState, useCallback, useEffect } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useUnoGame } from '../hooks/useUnoGame'
import { GameTable } from '../components/GameTable'
import { LaughReaction } from '../components/LaughReaction'
import { generateDeck, shuffle, isPlayable, cardEffect } from '../shared/rules'
import type { Card, CardColor, Player, ReactionType } from '../shared/types'

export default function Game() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const roomFromUrl = searchParams.get('room') || ''
  const mode = searchParams.get('mode') || 'room'
  const name = searchParams.get('name') || 'Jugador'
  const isHost = searchParams.get('host') === 'true'
  const playerIdFromUrl = searchParams.get('playerId')
  const cpuPlayerIdFromUrl = searchParams.get('cpuPlayerId')

  const [myPlayerId] = useState(() => {
    // Punto 1: recuperar playerId de la URL o del localStorage para que una
    // recarga no deje a B sin identidad en la pantalla de juego.
    if (playerIdFromUrl) return playerIdFromUrl
    if (roomFromUrl) {
      const saved = localStorage.getItem(`uno-player-id-${roomFromUrl}`)
      if (saved) return saved
    }
    return `p-${Math.random().toString(36).slice(2, 9)}`
  })
  const [cpuPlayerId] = useState(() => cpuPlayerIdFromUrl || `cpu-${Math.random().toString(36).slice(2, 9)}`)
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null)
  const [showColorPicker, setShowColorPicker] = useState(false)
  const [cpuHand, setCpuHand] = useState<Card[]>([])

  // Solo el jugador local; el servidor completa el resto al unirse.
  const initialPlayer = {
    playerId: myPlayerId,
    username: name,
    isCreator: isHost,
    hand: [],
    hasUnoDeclared: false,
    reaction: 'none' as ReactionType,
    joinedAt: Date.now(),
  }

  // Jugador CPU (solo en modo vs CPU): se crea localmente y sus jugadas se
  // calculan en el cliente con shared/rules, enviadas por los endpoints
  // existentes como cualquier otro jugador.
  const cpuPlayer: Player | null = mode === 'cpu'
    ? {
        playerId: cpuPlayerId,
        username: 'CPU',
        isCreator: false,
        hand: [],
        hasUnoDeclared: false,
        reaction: 'none' as ReactionType,
        joinedAt: Date.now(),
      }
    : null

  const initialPlayers = cpuPlayer ? [initialPlayer, cpuPlayer] : [initialPlayer]

  // Mazo local simulado para el CPU: se reparte al montar y se mantiene
  // sincronizado con las jugadas que el CPU envía al servidor.
  useEffect(() => {
    if (mode === 'cpu' && cpuHand.length === 0) {
      const deck = shuffle(generateDeck())
      // Repartir 7 cartas al CPU (después de las 7 del humano en el mazo barajado)
      setCpuHand(deck.slice(7, 14))
    }
  }, [mode, cpuHand.length])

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
  } = useUnoGame(initialPlayers, myPlayerId, roomFromUrl || undefined, mode === 'cpu')

  // Guardia defensiva: room puede venir sin players o players no ser un array (modo CPU sin sala previa)
  const safePlayers = room && Array.isArray(room.players) ? room.players : initialPlayers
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

  // Lógica de CPU simple: juega automáticamente cuando le toca.
  // Calcula la jugada en el cliente con shared/rules y la envía por los
  // endpoints existentes como cualquier otro jugador.
  useEffect(() => {
    if (!room || gameState?.currentPlayerId !== cpuPlayerId || room.status !== 'playing') return

    const timer = setTimeout(async () => {
      // Si el CPU se quedó con 1 carta, declarar UNO primero
      if (cpuHand.length === 1) {
        try {
          await declareUno(cpuPlayerId)
        } catch {
          // Ignorar errores; el servidor validará
        }
        return
      }

      const topCard = gameState?.topCard
      if (!topCard) return

      const playableCard = cpuHand.find((c) =>
        c.color === topCard.color ||
        c.value === topCard.value ||
        c.color === 'wild'
      )

      if (playableCard) {
        const chosenColor = playableCard.color === 'wild' ? 'red' : undefined
        try {
          await playCard(cpuPlayerId, playableCard.id, chosenColor)
          setCpuHand((prev) => prev.filter((c) => c.id !== playableCard.id))
        } catch {
          // El servidor rechazó (posible divergencia de mazo local);
          // se reintentará en el próximo ciclo de polling.
        }
      } else {
        try {
          await drawCard(cpuPlayerId)
          // El servidor roba una carta para el CPU; localmente añademos
          // una carta simulada para mantener la mano del CPU con contenido.
          const deck = shuffle(generateDeck())
          const randomCard = deck[0]
          if (randomCard) {
            setCpuHand((prev) => [...prev, { ...randomCard, ownerId: cpuPlayerId }])
          }
        } catch {
          // Ignorar errores de robo
        }
      }
    }, 1500)
    return () => clearTimeout(timer)
  }, [gameState, cpuPlayerId, cpuHand, room, mode, playCard, drawCard, declareUno])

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

  // Punto 1: el círculo de color lee activeColor del estado (servidor lo expone
  // tras comodín). Fallback a topCard si el servidor aún no lo envía.
  const serverActiveColor = gameState?.activeColor
  const inferredColor =
    gameState?.topCard.color === 'wild' ? null : gameState?.topCard.color
  const activeColor = (serverActiveColor ?? inferredColor) as CardColor | null
  const drewThisTurn = gameState?.drewThisTurn ?? false
  const hasPlayableCard =
    gameState?.hasPlayableCard ??
    (me?.hand ?? []).some(
      (c) =>
        c.color === activeColor ||
        c.value === gameState?.topCard.value ||
        c.color === 'wild'
    )

  // Reglas de robo (clásicas, alineadas con el servidor):
  // - drawPenalty > 0: robo forzoso (obligatorio)
  // - drawPenalty === 0: robo libre solo si NO hay carta jugable
  // - drewThisTurn === true: tras robo libre, solo jugar carta robada o pasar
  const canDraw =
    isMyTurnBool &&
    ((gameState?.drawPenalty ?? 0) > 0 || !hasPlayableCard) &&
    !drewThisTurn
  const canPassTurn = isMyTurnBool && drewThisTurn && !hasPlayableCard

  const handleDrawCard = useCallback(() => {
    if (!isMyTurnBool) return
    drawCard(myPlayerId)
    setSelectedCardId(null)
  }, [isMyTurnBool, drawCard, myPlayerId])

  const handlePassTurn = useCallback(() => {
    if (!canPassTurn) return
    nextTurn()
  }, [canPassTurn, nextTurn])

  const handleDeclareUno = useCallback(() => {
    declareUno(myPlayerId)
  }, [declareUno, myPlayerId])

  // Las variables de reglas de robo se declaran arriba (antes de handleDrawCard).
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
  const remotePlayers = safePlayers.filter((p) => p.playerId !== myPlayerId)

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
          remotePlayers={remotePlayers}
          currentPlayerId={gameState?.currentPlayerId ?? null}
          direction={gameState?.direction ?? 'clockwise'}
          topCard={gameState?.topCard ?? { id: 'top-1', color: 'red', value: '0', ownerId: null }}
          deckCount={gameState?.deckSize ?? 0}
          onExit={() => navigate('/')}
          onDrawCard={handleDrawCard}
          onPlayCard={handlePlayCard}
          onDeclareUno={handleDeclareUno}
          onPassTurn={handlePassTurn}
          myPlayerId={myPlayerId}
          selectedCardId={selectedCardId}
          onSelectCard={setSelectedCardId}
          activeColor={activeColor}
          isMyTurn={isMyTurnBool}
          hasUnoButton={hasUnoButton(myPlayerId)}
          unoDisabled={!hasUnoButton(myPlayerId)}
          handCards={me?.hand ?? []}
          drawPenalty={gameState?.drawPenalty ?? 0}
          hasPlayableCard={hasPlayableCard}
          drewThisTurn={drewThisTurn}
          canDraw={canDraw}
          canPassTurn={canPassTurn}
        />
      )}

      {error && (
        <div className="fixed top-4 left-4 right-4 flex justify-center z-50">
          <div className="bg-[#D94848]/10 border border-[#D94848]/30 text-[#D94848] text-xs font-semibold uppercase px-3 py-2 rounded-lg">
            {error}
          </div>
        </div>
      )}

      {/* Guarda contra pantalla negra: si el juego dice playing pero faltan datos esenciales,
          mostrar error claro con salida en lugar de renderizar vacío. */}
      {room && room.status === 'playing' && (!gameState || !gameState.topCard) && (
        <div className="min-h-[100dvh] flex flex-col items-center justify-center p-1.5 bg-[#0A0D12]">
          <div className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-4 text-center">
            <h2 className="text-xl font-black italic uppercase text-white mb-2">Datos incompletos</h2>
            <p className="text-xs font-semibold tracking-widest text-[#6B7280] mb-4">
              No se pudo cargar el estado de la partida. Reintentando...
            </p>
            <button
              onClick={() => fetchState()}
              className="btn-primary w-full h-12 text-white"
            >
              Reintentar
            </button>
            <button
              onClick={() => navigate('/')}
              className="btn-secondary w-full h-12 text-[#D1D5DB]"
            >
              Volver al lobby
            </button>
          </div>
        </div>
      )}

      <LaughReaction visible={reaction.type === 'laugh'} targetUsername={reaction.targetId} />
    </div>
  )
}
