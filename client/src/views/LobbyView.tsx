import React, { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { createRoom } from '../api/unoApi'
import { UnoButton } from '../components/UnoButton'
import { UnoToggle } from '../components/UnoToggle'
import { UnoInput } from '../components/UnoInput'

export const LobbyView: React.FC = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [dirtyMode, setDirtyMode] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleCreateRoom = async () => {
    if (!name.trim()) return
    setLoading(true)
    try {
      const res = await createRoom(name.trim())
      if (res.ok && res.roomId) {
        navigate(`/lobby?room=${res.roomId}&name=${encodeURIComponent(name.trim())}&creator=true&playerId=${res.playerId}`)
      }
    } catch {
      // Error manejado por el componente de error si existe
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--bg-canvas)] flex flex-col items-center justify-center p-4 font-display text-white">
      {/* Radial gradient sutil en la parte superior */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-blue-500/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="relative z-10 w-full max-w-[380px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[24px] p-6 flex flex-col gap-4">

        {/* BrandLogo */}
        <div className="flex items-center gap-2 mb-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#22D3EE] to-[#3B82F6] rotate-12 flex items-center justify-center text-[0.6rem] font-bold">
            U
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold italic uppercase tracking-tight text-white">UNO</span>
            <span className="text-xl font-bold italic uppercase tracking-tight text-[#3B82F6]">Social</span>
          </div>
        </div>
        <p className="text-[#6B7280] label-xs text-center">Juega UNO con amigos o contra la CPU</p>

        {/* PlayerNameInput */}
        <UnoInput
          label="Tu nombre de usuario"
          value={name}
          onChange={setName}
          placeholder="Escribí tu nombre"
          disabled={loading}
        />

        {/* ModeToggleCard */}
        <UnoToggle
          label="Modo sucio"
          description="Activa efectos especiales de juego"
          checked={dirtyMode}
          onChange={setDirtyMode}
          icon="★"
        />

        {/* ActionGroup */}
        <div className="flex flex-col gap-3 mt-2">
          <UnoButton variant="primary" onClick={handleCreateRoom} disabled={!name.trim() || loading} className="w-full h-[48px]">
            {loading ? 'Creando...' : 'Crear sala'}
          </UnoButton>
          <UnoButton
            variant="secondary"
            onClick={() => navigate(`/unirse?name=${encodeURIComponent(name)}`)}
            disabled={!name.trim() || loading}
            className="w-full h-[48px]"
          >
            Unirse a sala
          </UnoButton>
          <UnoButton
            variant="secondary"
            onClick={() => navigate(`/juego?mode=cpu&name=${encodeURIComponent(name)}`)}
            disabled={!name.trim() || loading}
            className="w-full h-[48px]"
          >
            Jugar vs CPU
          </UnoButton>
        </div>
      </div>
    </div>
  )
}
