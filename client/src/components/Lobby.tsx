import React from 'react'
import type { Player } from '../../shared/types'

interface LobbyProps {
  players: Player[]
  currentUserId: string | null
  onStartGame: () => void
  canStart: boolean
  roomCode: string
  isStarted: boolean
}

export const Lobby: React.FC<LobbyProps> = ({
  players,
  currentUserId,
  onStartGame,
  canStart,
  roomCode,
  isStarted,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex justify-between items-start mb-8">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Sala de juego</h1>
            <p className="text-slate-600">Código: <span className="font-mono text-indigo-600 font-bold">{roomCode}</span></p>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-400 uppercase tracking-wider mb-1">Jugadores</div>
            <div className="text-lg font-bold text-slate-900">{players.length}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-6">
          <h2 className="text-xl font-bold text-slate-900 mb-4">Jugadores en la sala</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {players.map((p) => (
              <div
                key={p.playerId}
                className={`rounded-xl p-4 border flex items-center gap-3 ${
                  p.playerId === currentUserId
                    ? 'bg-indigo-50 border-indigo-200 ring-2 ring-indigo-500'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-sm font-bold">
                  {p.username.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div className="text-sm font-medium text-slate-900">{p.username}</div>
                  {p.isCreator && <div className="text-xs text-indigo-600 font-bold">Creador de la sala</div>}
                </div>
              </div>
            ))}
          </div>

          {canStart && (
            <div className="mt-6 flex justify-end">
              <button
                onClick={onStartGame}
                className="rounded-lg bg-indigo-600 px-6 py-3 text-white font-semibold hover:bg-indigo-700 transition-colors"
                disabled={isStarted}
              >
                {isStarted ? 'Partida iniciada' : 'Iniciar juego'}
              </button>
            </div>
          )}
        </div>

        {!canStart && (
          <div className="mt-6 rounded-xl bg-amber-50 border border-amber-200 p-4">
            <p className="text-sm text-amber-800">
              Esperando a que el creador inicie la partida. Solo el creador puede empezar el juego.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
