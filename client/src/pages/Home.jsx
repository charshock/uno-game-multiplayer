import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createRoom, joinRoom, getClientId } from '../api/unoApi'

export default function Home() {
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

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
        <p className="text-xs font-semibold tracking-widest text-[#6B7280] uppercase">Juego de cartas multijugador</p>
      </div>

      {error && (
        <div className="w-full max-w-[380px] mb-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-[#D94848]/10 border border-[#D94848]/30 text-[#D94848] text-xs font-semibold uppercase">
          {error}
          <button
            onClick={() => setError(null)}
            className="ml-auto text-[#D94848] hover:underline"
          >
            Cerrar
          </button>
        </div>
      )}

      <div className="w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-1">
        <div className="flex flex-col gap-0.5">
          <label className="text-xs font-semibold tracking-widest uppercase text-[#D1D5DB]">Tu nombre</label>
          <input
            className="w-full h-12 bg-[#090B0E] border border-[rgba(255,255,255,0.08)] rounded-12 px-4 text-white font-semibold italic uppercase placeholder-[#6B7280] outline-none focus:border-[#3B82F6]"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Escribí tu nombre"
          />
        </div>

        <div className="flex flex-col gap-0.5 mt-4">
          <button
            onClick={async () => {
              setLoading(true)
              try {
                const res = await createRoom(name)
                if (res.ok && res.roomId) {
                  setError(null)
                  navigate(`/lobby?room=${res.roomId}&name=${encodeURIComponent(name)}&creator=true&playerId=${res.playerId}`)
                } else {
                  setError(res.error || 'No se pudo crear la sala')
                }
              } catch {
                setError('No se pudo crear la sala')
              } finally {
                setLoading(false)
              }
            }}
            disabled={!name || loading}
            className="btn-primary disabled:opacity-40 disabled:cursor-not-allowed text-white"
          >
            {loading ? 'Creando...' : 'Crear sala'}
          </button>
          <button
            onClick={() => navigate(`/unirse?name=${encodeURIComponent(name)}`)}
            disabled={loading}
            className="btn-secondary text-[#D1D5DB]"
          >
            Unirse a sala
          </button>
          <button
            onClick={async () => {
              setLoading(true)
              try {
                const res = await createRoom(name)
                if (res.ok && res.roomId) {
                  setError(null)
                  // Unirse como segundo jugador (CPU) a la sala recién creada
                  const cpuRes = await joinRoom(res.roomId, 'CPU', getClientId())
                  const cpuPlayers = Array.isArray(cpuRes.players) ? cpuRes.players : []
                  const cpuPlayer = cpuPlayers.find((p) => p.username === 'CPU' || p.playerId !== res.playerId)
                  const cpuPlayerId = cpuPlayer?.playerId || `cpu-${Math.random().toString(36).slice(2, 9)}`
                  navigate(`/juego?room=${res.roomId}&mode=cpu&playerId=${res.playerId}&cpuPlayerId=${encodeURIComponent(cpuPlayerId)}&host=true&name=${encodeURIComponent(name)}&cpuName=CPU`)
                } else {
                  setError(res.error || 'No se pudo crear la sala')
                }
              } catch {
                setError('No se pudo crear la sala')
              } finally {
                setLoading(false)
              }
            }}
            disabled={loading}
            className="btn-secondary text-[#D1D5DB]"
          >
            Jugar vs CPU
          </button>
        </div>
      </div>
    </div>
  )
}
