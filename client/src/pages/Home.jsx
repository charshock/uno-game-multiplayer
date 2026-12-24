import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createRoom, joinRoom } from '../api/unoApi'

export default function Home() {
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full space-y-6 p-8 rounded-2xl bg-white shadow-sm border border-slate-200">
        <h1 className="text-3xl font-bold text-slate-900">UNO</h1>
        <p className="text-slate-600">Juego multijugador minimalista</p>

        <div className="space-y-3">
          <label className="block text-sm font-medium text-slate-700">Tu nombre de usuario</label>
          <input
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Escribí tu nombre"
          />
        </div>

        <div className="space-y-2">
          <button
            onClick={async () => {
              setLoading(true)
              try {
                const res = await createRoom(name)
                if (res.ok && res.roomId) {
                  navigate(`/lobby?room=${res.roomId}&name=${encodeURIComponent(name)}&creator=true&playerId=${res.playerId}`)
                } else {
                  alert(res.error || 'No se pudo crear la sala')
                }
              } catch {
                alert('No se pudo crear la sala')
              } finally {
                setLoading(false)
              }
            }}
            disabled={!name || loading}
            className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-indigo-700"
          >
            {loading ? 'Creando...' : 'Crear sala'}
          </button>
          <button
            onClick={() => navigate(`/unirse?name=${encodeURIComponent(name)}`)}
            disabled={!name || loading}
            className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-700 font-semibold hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Unirse a sala
          </button>
          <button
            onClick={() => navigate(`/juego?mode=cpu&name=${encodeURIComponent(name)}`)}
            disabled={!name || loading}
            className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-700 font-semibold hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Jugar vs CPU
          </button>
        </div>
      </div>
    </div>
  )
}
