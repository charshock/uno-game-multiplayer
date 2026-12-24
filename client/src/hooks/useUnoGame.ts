import { useState, useCallback, useEffect, useRef } from 'react'
import type { Card, CardColor, CardValue, GameDirection, GameState, Player, Room, RoomStatus } from '../shared/types'
// Nota: la validación de jugadas se hace exclusivamente en el servidor.
// No importamos validate* de '../shared/rules' aquí para evitar que el cliente
// salte la validación server-side. El servidor es la fuente de verdad.
import { colorToTailwind, valueLabel } from '../utils/cardUtils'
import {
  createRoom as apiCreateRoom,
  joinRoom as apiJoinRoom,
  getGameState,
  advanceTurn,
  playCardApi,
  drawCardApi,
  declareUnoApi,
  unoPenaltyApi,
  chooseColorApi,
} from '../api/unoApi'

const POLL_INTERVAL = 2500

/* ------------------------------------------------------------------ */
/* Utilidades de id                                                   */
/* ------------------------------------------------------------------ */

const makeId = () => Math.random().toString(36).slice(2, 9)
const makeRoomCode = () => makeId().toUpperCase().slice(0, 6)

/* ------------------------------------------------------------------ */
/* Hook de juego conectado a las APIs reales                          */
/* ------------------------------------------------------------------ */

export function useUnoGame(initialPlayers: Player[], myPlayerId?: string) {
  const [room, setRoom] = useState<Room>({
    roomId: initialPlayers[0]?.roomId || makeRoomCode(),
    creatorId: initialPlayers[0]?.playerId || myPlayerId || makeId(),
    name: null,
    players: initialPlayers.map((p, i) => ({ ...p, isCreator: i === 0 })),
    status: 'waiting',
    createdAt: Date.now(),
    gameState: null,
  })

  const [error, setError] = useState<string | null>(null)
  const [reaction, setReaction] = useState<{ type: 'laugh' | 'none'; targetId?: string; ts: number }>({ type: 'none' })

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const myPlayerIdRef = useRef(myPlayerId || initialPlayers[0]?.playerId || makeId())

  /* ----- polling de estado desde el servidor ----- */

  const fetchState = useCallback(async () => {
    try {
      const data = await getGameState(room.roomId, myPlayerIdRef.current)
      if (!data.ok) return

      // Actualizar mano propia y estado seguro del servidor
      const updatedPlayers = room.players.map((p) => {
        const sp = data.players.find((x: any) => x.playerId === p.playerId)
        return sp
          ? { ...p, handSize: sp.handSize, hasUnoDeclared: sp.hasUnoDeclared, reaction: sp.reaction }
          : p
      })

      setRoom((prev) => ({
        ...prev,
        players: updatedPlayers,
        status: data.status,
        gameState: data.gameState || prev.gameState,
      }))

      // Revelar mano propia si el servidor la envía
      if (data.myHand) {
        const meIdx = updatedPlayers.findIndex((p) => p.playerId === myPlayerIdRef.current)
        if (meIdx >= 0) {
          setRoom((prev) => {
            const np = [...prev.players]
            np[meIdx] = { ...np[meIdx], hand: data.myHand }
            return { ...prev, players: np }
          })
        }
      }

      // Detectar UNO pendiente de otro jugador y lanzar reacción de risa
      if (data.gameState && data.gameState.unoRequired) {
        const unoPending = updatedPlayers.find(
          (p) => p.handSize === 1 && !p.hasUnoDeclared && p.playerId !== myPlayerIdRef.current
        )
        if (unoPending && data.gameState.lastAction?.playerId !== myPlayerIdRef.current) {
          setReaction({ type: 'laugh', targetId: unoPending.username, ts: Date.now() })
        }
      }
    } catch {
      // Fallar silencioso en polling: el servidor puede no estar listo todavía
    }
  }, [room.roomId])

  useEffect(() => {
    pollRef.current = setInterval(fetchState, POLL_INTERVAL)
    fetchState()
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [fetchState])

  /* ----- acciones que llaman a la API y luego refrescan ----- */

  const startGame = useCallback(async () => {
    setError(null)
    try {
      // Usar el endpoint server-side rooms/start para iniciar la partida.
      // Solo el creador puede iniciar, y el servidor valida el estado waiting.
      const res = await fetch(`${process.env.NODE_ENV === "development" ? "http://localhost:3000" : ""}/api/rooms/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: room.roomId, playerId: myPlayerIdRef.current }),
      })
      const data = await res.json()
      if (!data.ok) {
        setError(data.error || 'Error al iniciar la partida')
        return
      }
      setRoom((prev) => ({ ...prev, status: 'playing', gameState: data.gameState, players: data.players || prev.players }))
      await fetchState()
    } catch (err: any) {
      setError(err.message || 'Error al crear la sala')
    }
  }, [room, fetchState])

  const playCard = useCallback(
    async (playerId: string, cardId: string, chosenColor?: CardColor) => {
      // Validación exclusivamente server-side. El cliente no valida localmente.
      setError(null)
      try {
        await playCardApi(room.roomId, playerId, cardId, chosenColor)
        await fetchState()
      } catch (err: any) {
        setError(err.message || 'Error al jugar la carta')
      }
    },
    [room, fetchState]
  )

  const drawCard = useCallback(async (playerId: string) => {
    setError(null)
    try {
      await drawCardApi(room.roomId, playerId)
      await fetchState()
    } catch (err: any) {
      setError(err.message || 'Error al robar la carta')
    }
  }, [room, fetchState])

  const declareUno = useCallback(async (playerId: string) => {
    setError(null)
    try {
      await declareUnoApi(room.roomId, playerId)
      await fetchState()
    } catch (err: any) {
      setError(err.message || 'Error al declarar UNO')
    }
  }, [room, fetchState])

  const chooseColor = useCallback(async (playerId: string, color: CardColor) => {
    try {
      await chooseColorApi(room.roomId, playerId, color)
      await fetchState()
    } catch (err: any) {
      setError(err.message || 'Error al elegir el color')
    }
  }, [room, fetchState])

  const nextTurn = useCallback(async () => {
    try {
      await advanceTurn(room.roomId, myPlayerIdRef.current)
      await fetchState()
    } catch (err: any) {
      setError(err.message || 'Error al avanzar el turno')
    }
  }, [room, fetchState])

  const doReaction = useCallback((type: 'laugh' | 'none', targetId?: string) => {
    setReaction({ type, targetId, ts: Date.now() })
    setTimeout(() => setReaction({ type: 'none' }), 3000)
  }, [])

  /* ----- derivados ----- */

  const currentPlayer = room.players.find((p) => p.playerId === room.gameState?.currentPlayerId)
  const isMyTurn = (playerId: string) =>
    Boolean(room.gameState && room.gameState.currentPlayerId === playerId && room.status === 'playing')
  const hasUnoButton = (playerId: string) => {
    const p = room.players.find((x) => x.playerId === playerId)
    return Boolean(p && p.handSize === 1 && !p.hasUnoDeclared)
  }

  return {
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
  }
}

export { makeId, makeRoomCode }
export type { Card, CardColor, CardValue, GameDirection, GameState, Player, Room, RoomStatus }
