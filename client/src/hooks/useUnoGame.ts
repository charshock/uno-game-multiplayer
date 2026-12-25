import { useState, useCallback, useEffect, useRef } from 'react'
import type { Card, CardColor, CardValue, GameDirection, GameState, Player, Room, RoomStatus } from '../shared/types'
// Nota: la validación de jugadas se hace exclusivamente en el servidor.
// No importamos validate* de '../shared/rules' aquí para evitar que el cliente
// salte la validación server-side. El servidor es la fuente de verdad.
import { colorToTailwind, valueLabel } from '../utils/cardUtils'
import {
  createRoom as apiCreateRoom,
  joinRoom as apiJoinRoom,
  startRoom as apiStartRoom,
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

export function useUnoGame(initialPlayers: Player[], myPlayerId?: string, roomId?: string, isCpu = false) {
  const [room, setRoom] = useState<Room>({
    roomId: roomId || initialPlayers[0]?.roomId || makeRoomCode(),
    creatorId: initialPlayers[0]?.playerId || myPlayerId || makeId(),
    name: null,
    players: (Array.isArray(initialPlayers) ? initialPlayers : [initialPlayers]).map((p, i) => ({ ...p, isCreator: i === 0 })),
    status: 'waiting',
    createdAt: Date.now(),
    gameState: null,
  })

  const [error, setError] = useState<string | null>(null)
  const [reaction, setReaction] = useState<{ type: 'laugh' | 'none'; targetId?: string; ts: number }>({ type: 'none' })
  const [roomNotFound, setRoomNotFound] = useState(false)

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const myPlayerIdRef = useRef(myPlayerId || initialPlayers[0]?.playerId || makeId())
  const notFoundCountRef = useRef(0)
  const isCpuRef = useRef(isCpu)

  /* ----- polling de estado desde el servidor ----- */

  const fetchState = useCallback(async () => {
    try {
      const data = await getGameState(room.roomId, myPlayerIdRef.current)
      if (!data.ok) return

      // Éxito: resetear contador de fallos consecutivos y limpiar errores previos
      notFoundCountRef.current = 0
      setError(null)

      // Guardia defensiva: validar que players sea un array antes de mapear
      const currentPlayers = Array.isArray(room.players) ? room.players : []
      const serverPlayers = Array.isArray(data.players) ? data.players : []

      // Actualizar mano propia y estado seguro del servidor (jugadores que ya
      // están en el estado local).
      const updatedPlayers = currentPlayers.map((p) => {
        const sp = serverPlayers.find((x: any) => x.playerId === p.playerId)
        return sp
          ? { ...p, handSize: sp.handSize, hasUnoDeclared: sp.hasUnoDeclared, reaction: sp.reaction }
          : p
      })

      // Agregar jugadores remotos del servidor que aún no están en el estado
      // local (p.ej. oponentes que se unieron después de que este cliente
      // arrancó). Sin esto, la fila de oponentes arriba de la mesa queda vacía.
      const existingIds = new Set(updatedPlayers.map((p) => p.playerId))
      const mergedPlayers = [...updatedPlayers]
      for (const sp of serverPlayers) {
        if (!existingIds.has(sp.playerId)) {
          mergedPlayers.push({
            playerId: sp.playerId,
            username: sp.username,
            isCreator: sp.isCreator,
            hand: [],
            hasUnoDeclared: sp.hasUnoDeclared,
            reaction: sp.reaction,
            joinedAt: Date.now(),
          })
          existingIds.add(sp.playerId)
        }
      }

      setRoom((prev) => ({
        ...prev,
        players: mergedPlayers,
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
    } catch (err: any) {
      // Modo CPU: la sala es local; el servidor puede no tenerla. Silenciar
      // 404 y 503 sin contar fallos ni marcar la sala como perdida.
      if (isCpuRef.current) {
        if (err.status === 503 && err.retryable === true) {
          setError('Reconectando con la sala...')
        }
        return
      }
      // 503 con retryable: degradación temporal del servidor (Redis en cooldown).
      // No es error de sala inexistente: mostrar reconectando y seguir polling
      // sin contar fallos ni limpiar la sesión.
      if (err.status === 503 && err.retryable === true) {
        setError('Reconectando con la sala...')
        return
      }
      // 404 real: notFound:true, o 404 sin retryable (compatibilidad transitoria
      // antes de que el servidor envíe retryable en todos los caminos).
      if (err.status === 404 && (err.notFound === true || err.retryable !== true)) {
        notFoundCountRef.current += 1
        if (notFoundCountRef.current >= 6) {
          setRoomNotFound(true)
        }
        return
      }
      setError(err.message || 'Error al consultar el estado de la partida')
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
      const data = await apiStartRoom(room.roomId, myPlayerIdRef.current)
      if (!data.ok) {
        setError(data.error || 'Error al iniciar la partida')
        return
      }
      setRoom((prev) => ({ ...prev, status: 'playing', gameState: data.gameState, players: data.players || prev.players }))
      await fetchState()
    } catch (err: any) {
      // Modo CPU: la sala es local; silenciar 404 y 503 sin marcar perdida.
      if (isCpuRef.current) {
        if (err.status === 503 && err.retryable === true) {
          setError('Reconectando con la sala...')
        }
        return
      }
      // 503 con retryable: degradación temporal, no marcar sala como perdida.
      if (err.status === 503 && err.retryable === true) {
        setError('Reconectando con la sala...')
        return
      }
      // 400 "La partida ya está en curso": doble-init legítimo.
      // Obtener el estado actual y entrar a la partida en lugar de error fatal.
      if (err.status === 400) {
        await fetchState()
        return
      }
      // 404 real: la sala no existe en el servidor.
      if (err.status === 404 && (err.notFound === true || err.retryable !== true)) {
        setRoomNotFound(true)
        return
      }
      setError(err.message || 'Error al iniciar la partida')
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

  const safeRoomPlayers = Array.isArray(room.players) ? room.players : []
  const currentPlayer = safeRoomPlayers.find((p) => p.playerId === room.gameState?.currentPlayerId)
  const isMyTurn = (playerId: string) =>
    Boolean(room.gameState && room.gameState.currentPlayerId === playerId && room.status === 'playing')
  const hasUnoButton = (playerId: string) => {
    const p = safeRoomPlayers.find((x) => x.playerId === playerId)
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
    roomNotFound,
  }
}

export { makeId, makeRoomCode }
export type { Card, CardColor, CardValue, GameDirection, GameState, Player, Room, RoomStatus }
