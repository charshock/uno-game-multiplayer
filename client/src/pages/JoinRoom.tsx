import React, { useState, useRef, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { joinRoom as apiJoinRoom, getClientId } from '../api/unoApi'

export default function JoinRoom() {
  const [name] = useSearchParams()
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [playerName, setPlayerName] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  // Cancelar request pendiente al desmontar para evitar doble error.
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort()
        abortRef.current = null
      }
    }
  }, [])

  const JOIN_MAX_RETRIES = 3
  const RETRY_BASE_MS = 800

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const join = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!code) {
      setError('Ingresá un código de sala')
      return
    }
    if (loading) return // prevenir doble envío
    setLoading(true)
    setError('')
    const ac = new AbortController()
    abortRef.current = ac
    const pid = `p-${Math.random().toString(36).slice(2, 9)}`
    let data: any = null
    let joined = false
    let attempts = 0
    try {
      for (;;) {
        attempts += 1
        try {
          data = await apiJoinRoom(code.toUpperCase(), playerName || 'Jugador', getClientId())
          if (ac.signal.aborted) return
          if (data.ok) {
            joined = true
            break
          }
          // {ok:false, retryable:true} sin playerId: reintentar con el mismo clientId (punto 2)
          if (data.retryable === true && attempts < JOIN_MAX_RETRIES) {
            await sleep(RETRY_BASE_MS * attempts)
            continue
          }
          setError(data.error || 'No se pudo unirse')
          return
        } catch (err: any) {
          if (ac.signal.aborted) return
          if (err.status === 503 && err.retryable === true && attempts < JOIN_MAX_RETRIES) {
            await sleep(RETRY_BASE_MS * attempts)
            continue
          }
          throw err
        }
      }
      if (ac.signal.aborted) return
      if (joined) {
        const joinedPlayerId = data.playerId || pid
        // Punto 1: persistir playerId por sala y pasarlo en la URL del lobby
        // para que una recarga no deje a B sin identidad.
        localStorage.setItem(`uno-player-id-${code.toUpperCase()}`, joinedPlayerId)
        navigate(`/lobby?room=${code.toUpperCase()}&name=${encodeURIComponent(playerName || 'Jugador')}&playerId=${joinedPlayerId}`)
      }
    } catch (err: any) {
      if (ac.signal.aborted) return
      setError(err.message || 'No se pudo unirse a la sala')
    } finally {
      if (abortRef.current === ac) abortRef.current = null
      setLoading(false)
    }
  }

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center p-1.5 bg-[#0A0D12]">
      <div className="flex flex-col items-center gap-2 mb-8">
        <div className="relative inline-flex">
          <div
            className="w-8 h-8 rounded-lg bg-gradient-to-tr from-[#22D3EE] to-[#3B82F6] rotate-12 flex items-center justify-center"
            style={{ transform: 'rotate(12deg)' }}
          >
            <span className="text-[#0A0D12] font-black text-xs italic uppercase">U</span>
          </div>
        </div>
        <div className="flex items-baseline gap-1">
          <span className="text-4xl font-black italic uppercase tracking-tight text-white">Uno</span>
          <span className="text-4xl font-black italic uppercase tracking-tight text-[#3B82F6]">Social</span>
        </div>
        <p className="text-xs font-semibold tracking-widest text-[#6B7280] uppercase">Unirse a una sala existente</p>
      </div>

      <div className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-1">
        {error && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#D94848]/10 border border-[#D94848]/30 text-[#D94848] text-xs font-semibold uppercase">
            {error}
          </div>
        )}

        <form onSubmit={join} className="flex flex-col gap-0.5">
          <label className="text-xs font-semibold tracking-widest uppercase text-[#D1D5DB]">Tu nombre (opcional)</label>
          <input
            className="w-full h-12 bg-[#090B0E] border border-[rgba(255,255,255,0.08)] rounded-12 px-4 text-white placeholder-[#6B7280] outline-none focus:border-[#3B82F6]"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="Jugador"
          />
          <label className="text-xs font-semibold tracking-widest uppercase text-[#D1D5DB]">Código de sala</label>
          <input
            className="w-full h-12 bg-[#090B0E] border border-[rgba(255,255,255,0.08)] rounded-12 px-4 text-white font-mono font-bold uppercase placeholder-[#6B7280] outline-none focus:border-[#3B82F6]"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={6}
          />
          <button
            className="btn-primary disabled:opacity-40 disabled:cursor-not-allowed text-white"
            type="submit"
            disabled={loading || !code}
          >
            {loading ? 'Uniendo...' : 'Unirse'}
          </button>
        </form>

        <button
          onClick={() => navigate('/')}
          className="mt-4 text-[0.6875rem] font-semibold tracking-widest uppercase text-[#6B7280] hover:text-white transition-colors"
        >
          ← Volver al inicio
        </button>
      </div>
    </div>
  )
}
