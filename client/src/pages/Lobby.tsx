import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { joinRoom, getGameState, getClientId } from '../api/unoApi'

const JOIN_MAX_RETRIES = 3
const POLL_INTERVAL_MS = 3000
const RETRY_BASE_MS = 800

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const playerStorageKey = (roomCode: string) => `uno-player-id-${roomCode}`

export default function Lobby() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const roomCode = searchParams.get('room') || ''
  const name = searchParams.get('name') || 'Jugador'
  const isCreator = searchParams.get('creator') === 'true'
  const playerIdFromUrl = searchParams.get('playerId') || null
  const clientId = getClientId()

  // playerId persistido: URL (primero) > localStorage > null.
  // Evita que B pierda su identidad al recargar y termine recibiendo 403.
  const persistedPlayerId = useMemo(() => {
    if (!roomCode) return null
    return localStorage.getItem(playerStorageKey(roomCode)) || null
  }, [roomCode])

  const [playerId, setPlayerId] = useState<string | null>(
    playerIdFromUrl || persistedPlayerId || null
  )
  const [players, setPlayers] = useState([
    { playerId: 'me', username: name, isCreator: isCreator, hand: [], hasUnoDeclared: false, reaction: 'none' },
  ])
  const [started, setStarted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [roomNotFound, setRoomNotFound] = useState(false)
  const [enterGame, setEnterGame] = useState(false)
  const notFoundCountRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const resumingRef = useRef(false)
  const [startLoading, setStartLoading] = useState(false)

  const canStart = isCreator && players.length >= 1

  const displayName = (username: string, playerId: string) => {
    if (username && !username.startsWith('p-')) return username
    const suffix = playerId.split('-').pop() || playerId.slice(-4)
    return `Jugador-${suffix}`
  }

  const cancelPending = () => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
  }

  const persistPlayerId = (pid: string) => {
    localStorage.setItem(playerStorageKey(roomCode), pid)
  }

  // Unirse / reanudar con idempotencia (clientId). Reintenta hasta 3 veces ante
  // 503 transitorio antes de mostrar error (punto 2).
  const joinWithRetry = useCallback(async () => {
    if (!roomCode) throw new Error('Falta el código de sala')
    let attempts = 0
    for (;;) {
      attempts += 1
      try {
        const res = await joinRoom(roomCode, name, clientId, playerId)
        if (res.ok) return res
        if (res.retryable === true && attempts < JOIN_MAX_RETRIES) {
          await sleep(RETRY_BASE_MS * attempts)
          continue
        }
        throw new Error(res.error || 'No se pudo unirse a la sala')
      } catch (err: any) {
        if (err.status === 503 && err.retryable === true && attempts < JOIN_MAX_RETRIES) {
          await sleep(RETRY_BASE_MS * attempts)
          continue
        }
        throw err
      }
    }
  }, [roomCode, name, clientId, playerId])

  const fetchPlayers = useCallback(async () => {
    if (!roomCode || !playerId) return
    try {
      const data = await getGameState(roomCode, playerId)
      notFoundCountRef.current = 0

      if (data.status === 'playing') {
        const serverPlayers = Array.isArray(data.players) ? data.players : []
        const imInGame = serverPlayers.some((p: any) => p.playerId === playerId)
        if (imInGame) {
          // Punto 4: navegación confirmada con la forma real del state
          // (players[].playerId + identidad del jugador).
          console.log('[Lobby] navegando a /juego', {
            roomCode,
            playerId,
            players: serverPlayers.length,
          })
          navigate(`/juego?room=${roomCode}&name=${encodeURIComponent(name)}&playerId=${playerId}`)
          return
        }
        // Punto 5: plan B si la navegación automática no disparó.
        setEnterGame(true)
        setError(null)
        return
      }

      setEnterGame(false)
      if (data.ok && Array.isArray(data.players)) {
        setPlayers(
          data.players.map((p: any) => ({
            playerId: p.playerId,
            username: p.username,
            isCreator: p.isCreator,
            hand: [],
            hasUnoDeclared: p.hasUnoDeclared,
            reaction: p.reaction,
          }))
        )
      } else if (data.ok && !Array.isArray(data.players)) {
        setError('La respuesta del servidor no es válida')
      }
    } catch (err: any) {
      // 503 con retryable: degradación temporal, seguir polling sin contar.
      if (err.status === 503 && err.retryable === true) {
        setError('Reconectando con la sala...')
        return
      }
      // 404 real: notFound:true, o 404 sin retryable (compat transitoria).
      if (err.status === 404 && (err.notFound === true || err.retryable !== true)) {
        notFoundCountRef.current += 1
        if (notFoundCountRef.current >= 6) {
          setRoomNotFound(true)
          setError('Esta sala ya no existe. Creá una nueva o uníte a otra.')
        }
        return
      }
      // Punto 3: 403 'No eres parte de esta sala' -> reanudar con clientId.
      if (err.status === 403) {
        if (resumingRef.current) {
          setError('No eres parte de esta sala. Uníte de nuevo para continuar.')
          return
        }
        resumingRef.current = true
        try {
          const res = await joinWithRetry()
          if (res.ok) {
            const resolved = res.playerId || playerId
            if (resolved !== playerId) setPlayerId(resolved)
            persistPlayerId(resolved)
            setPlayers(res.players || [])
            await fetchPlayers()
          }
        } catch (resumeErr: any) {
          setError(resumeErr.message || 'No se pudo recuperar la sala. Intentá unirte de nuevo.')
        } finally {
          resumingRef.current = false
        }
        return
      }
      setError(err.message || 'Error al consultar los jugadores')
    }
  }, [roomCode, playerId, navigate, name, joinWithRetry])

  useEffect(() => {
    if (!roomCode) return

    cancelPending()

    const init = async () => {
      // Sin identidad conocida: crearla y persistirla antes de unirse.
      if (!playerId) {
        const pid = `p-${Math.random().toString(36).slice(2, 9)}`
        setPlayerId(pid)
        persistPlayerId(pid)
        return
      }

      const ac = new AbortController()
      abortRef.current = ac
      try {
        // Unirse / reanudar (idempotente por clientId; reintenta 503 hasta 3x).
        const res = await joinWithRetry()
        if (ac.signal.aborted) return
        const resolved = res.playerId || playerId
        if (resolved !== playerId) setPlayerId(resolved)
        persistPlayerId(resolved)
        setPlayers(res.players || [])
        await fetchPlayers()
      } catch (err: any) {
        if (ac.signal.aborted) return
        if (err.status === 404 && (err.notFound === true || err.retryable !== true)) {
          setRoomNotFound(true)
          setError('Esta sala ya no existe. Creá una nueva o uníte a otra.')
          return
        }
        if (err.status === 403) {
          setError('No eres parte de esta sala. Uníte de nuevo para continuar.')
          return
        }
        setError(err.message || 'No se pudo unirse a la sala')
      } finally {
        if (abortRef.current === ac) abortRef.current = null
      }
    }

    init()

    const interval = setInterval(fetchPlayers, POLL_INTERVAL_MS)
    return () => {
      cancelPending()
      clearInterval(interval)
    }
  }, [roomCode, playerId, name, clientId, fetchPlayers, cancelPending])

  const handleStartGame = async () => {
    if (!isCreator || !playerId || startLoading) return

    setStartLoading(true)
    setError(null)
    try {
      const res = await fetch(
        `${process.env.NODE_ENV === "development" ? "http://localhost:3000" : ""}/api/rooms/start`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roomId: roomCode, playerId }),
        }
      )
      const data = await res.json()
      if (!data.ok) {
        // 503 con retryable: degradación temporal, no marcar sala como perdida.
        if (res.status === 503 && data.retryable === true) {
          setError('Reconectando con la sala...')
          setStartLoading(false)
          return
        }
        // 400 "La partida ya está en curso": doble-init legítimo, entrar a la partida.
        if (res.status === 400) {
          setStarted(true)
          navigate(`/juego?room=${roomCode}&host=true&name=${name}&playerId=${playerId}`)
          return
        }
        // 404 real: notFound:true, o 404 sin retryable (compat transitoria).
        if (res.status === 404 && (data.notFound === true || data.retryable !== true)) {
          setRoomNotFound(true)
          setError('Esta sala ya no existe. Creá una nueva o uníte a otra.')
          return
        }
        setError(data.error || 'No se pudo iniciar la partida')
        return
      }
      setStarted(true)
      navigate(`/juego?room=${roomCode}&host=true&name=${name}&playerId=${playerId}`)
    } catch (err: any) {
      setError(err.message || 'No se pudo iniciar la partida')
    } finally {
      setStartLoading(false)
    }
  }

  // Sala inexistente: pantalla de salida clara en lugar de quedarse esperando.
  if (roomNotFound) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center p-1.5 bg-[#0A0D12]">
        <div className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-4 text-center">
          <h2 className="text-xl font-black italic uppercase text-white mb-2">Sala no disponible</h2>
          <p className="text-xs font-semibold tracking-widest text-[#6B7280] mb-4">{error || 'Esta sala ya no existe. Creá una nueva o uníte a otra.'}</p>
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

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center p-1.5 bg-[#0A0D12]">
      <div className="flex flex-col items-center gap-2 mb-6">
        <div className="relative inline-flex">
          <div
            className="w-8 h-8 rounded-lg bg-gradient-to-tr from-[#22D3EE] to-[#3B82F6] rotate-12 flex items-center justify-center"
            style={{ transform: 'rotate(12deg)' }}
          >
            <span className="text-[#0A0D12] font-black text-xs italic uppercase">U</span>
          </div>
        </div>
        <div className="flex items-baseline gap-1">
          <span className="text-3xl font-black italic uppercase tracking-tight text-white">Uno</span>
          <span className="text-3xl font-black italic uppercase tracking-tight text-[#3B82F6]">Social</span>
        </div>
        <p className="text-xs font-semibold tracking-widest text-[#6B7280] uppercase">Juego de cartas multijugador</p>
      </div>

      <div
        className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-1"
      >
        <div className="flex flex-col gap-0.5">
          <label className="text-xs font-semibold tracking-widest uppercase text-[#D1D5DB]">Tu nombre</label>
          <input
            className="w-full h-12 bg-[#090B0E] border border-[rgba(255,255,255,0.08)] rounded-12 px-4 text-white font-semibold italic uppercase placeholder-[#6B7280] outline-none focus:border-[#3B82F6]"
            value={name}
            readOnly
            placeholder="Escribí tu nombre"
          />
        </div>

        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-semibold tracking-widest uppercase text-[#D1D5DB]">Modo de juego</span>
          <span className="text-xs font-medium text-white uppercase">rápido</span>
        </div>

        <div className="flex flex-col gap-0.5 mt-2">
          <button
            onClick={async () => {
              if (!roomCode) {
                navigate(`/crear-sala?name=${encodeURIComponent(name)}`)
                return
              }
              await handleStartGame()
            }}
            disabled={!canStart || started || !playerId || startLoading}
            className="btn-primary disabled:opacity-40 disabled:cursor-not-allowed text-white"
          >
            {startLoading ? 'Iniciando...' : started ? 'Partida iniciada' : canStart ? 'Iniciar juego' : 'Esperando jugador'}
          </button>
          <button
            onClick={() => navigate(`/unirse?name=${encodeURIComponent(name)}`)}
            className="btn-secondary text-[#D1D5DB]"
          >
            Unirse a otra sala
          </button>
          <button
            onClick={() => navigate('/')}
            className="btn-secondary text-[#D1D5DB]"
          >
            Volver al inicio
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 px-3 py-2 rounded-lg bg-[#D94848]/10 border border-[#D94848]/30 text-[#D94848] text-xs font-semibold uppercase">
          {error}
        </div>
      )}

      {enterGame && playerId && (
        <div className="mt-4 flex flex-col items-center gap-2">
          <p className="text-xs font-semibold tracking-widest uppercase text-[#6B7280]">
            La partida ya empezó y no entraste aún.
          </p>
          <button
            onClick={() =>
              navigate(`/juego?room=${roomCode}&name=${encodeURIComponent(name)}&playerId=${playerId}`)
            }
            className="btn-primary w-full h-12 text-white"
          >
            Entrar a la partida
          </button>
        </div>
      )}

      <div className="mt-6 flex flex-col items-center gap-1">
        <span className="text-xs font-semibold tracking-widest uppercase text-[#6B7280]">Sala</span>
        <span className="text-sm font-mono font-bold text-[#3B82F6] uppercase tracking-wider bg-[#16191E] border border-[#3B82F6]/30 rounded px-2 py-1">{roomCode || '—'}</span>
      </div>

      <div className="mt-6 flex items-center gap-2">
        <span className="text-xs font-semibold text-[#D1D5DB] uppercase">Jugadores:</span>
        {players.map((p) => (
          <span
            key={p.playerId}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold uppercase ${p.isCreator ? 'bg-[#3B82F6]/20 text-[#3B82F6] border border-[#3B82F6]/40' : 'bg-[#16191E] border border-[rgba(255,255,255,0.08)] text-[#D1D5DB]'}`}
          >
            {displayName(p.username, p.playerId)}
          </span>
        ))}
      </div>
    </div>
  )
}
