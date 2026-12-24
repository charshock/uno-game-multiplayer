import React, { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { createRoom } from '../api/unoApi'

export default function CreateRoom() {
  const [name] = useSearchParams()
  const navigate = useNavigate()
  const [roomCode, setRoomCode] = useState('')
  const [playerId, setPlayerId] = useState<string | null>(null)
  const [created, setCreated] = useState(false)
  const [loading, setLoading] = useState(false)

  const create = async () => {
    setLoading(true)
    try {
      const res = await createRoom(name.get('name') || 'Jugador')
      if (res.ok && res.roomId) {
        setRoomCode(res.roomId)
        setPlayerId(res.playerId)
        setCreated(true)
      } else {
        alert(res.error || 'No se pudo crear la sala')
      }
    } catch {
      alert('No se pudo crear la sala')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full space-y-6 p-8 rounded-2xl bg-white shadow-sm border border-slate-200">
        <h1 className="text-2xl font-bold text-slate-900">Crear sala</h1>
        <p className="text-slate-600">Sala de {name.get('name') || 'jugador'}</p>

        {!created ? (
          <button
            onClick={create}
            disabled={loading}
            className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-indigo-700"
          >
            {loading ? 'Creando...' : 'Crear sala'}
          </button>
        ) : (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Código de sala:</p>
              <input
                readOnly
                value={roomCode}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-indigo-600 font-mono text-center select-all focus:outline-none"
              />
              <p className="text-xs text-slate-500">Compartí este código para que otros se unan.</p>
            </div>
            <button
              onClick={() =>
                navigate(`/lobby?room=${roomCode}&name=${name.get('name')}&creator=true&playerId=${playerId}`)
              }
              className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-white font-semibold hover:bg-indigo-700"
            >
              Ir al lobby
            </button>
            <button
              onClick={() =>
                navigate(`/juego?room=${roomCode}&host=true&name=${name.get('name')}&playerId=${playerId}`)
              }
              className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-700 font-semibold hover:bg-slate-100"
            >
              Iniciar juego directamente
            </button>
          </>
        )}

        <a
          href="/"
          className="block text-center text-sm text-slate-500 hover:text-slate-700"
        >
          ← Volver al inicio
        </a>
      </div>
    </div>
  )
}
