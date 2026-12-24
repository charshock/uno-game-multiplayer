import React, { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { joinRoom as apiJoinRoom } from '../api/unoApi'

export default function JoinRoom() {
  const [name] = useSearchParams()
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const join = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!code) {
      setError('Ingresá un código de sala')
      return
    }
    setLoading(true)
    setError('')
    try {
      const playerId = `p-${Math.random().toString(36).slice(2, 9)}`
      const res = await apiJoinRoom(code.toUpperCase(), playerId, name.get('name') || 'Jugador')
      if (res.ok) {
        navigate(`/lobby?room=${code.toUpperCase()}&name=${encodeURIComponent(name.get('name') || 'Jugador')}`)
      } else {
        setError(res.error || 'No se pudo unirse')
      }
    } catch (err: any) {
      setError(err.message || 'No se pudo unirse a la sala')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full space-y-6 p-8 rounded-2xl bg-white shadow-sm border border-slate-200">
        <h1 className="text-2xl font-bold text-slate-900">Unirse a sala</h1>
        <p className="text-slate-600">Ingresá el código que te compartió el creador</p>

        {error && (
          <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
        )}

        <form onSubmit={join} className="space-y-3">
          <label className="block text-sm font-medium text-slate-700">Código de sala</label>
          <input
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900 uppercase focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={6}
          />
          <button
            className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-white font-semibold hover:bg-indigo-700"
            type="submit"
            disabled={loading}
          >
            {loading ? 'Uniendo...' : 'Unirse'}
          </button>
        </form>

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
