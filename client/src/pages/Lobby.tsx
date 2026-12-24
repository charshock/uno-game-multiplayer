import React, { useState, useEffect } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { Lobby } from '../components/Lobby'
import { joinRoom, getGameState } from '../api/unoApi'

export default function LobbyPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const roomCode = searchParams.get('room') || ''
  const name = searchParams.get('name') || 'Jugador'
  const isCreator = searchParams.get('creator') === 'true'
  const playerIdFromUrl = searchParams.get('playerId')

  const [playerId, setPlayerId] = useState<string | null>(playerIdFromUrl || null)
  const [players, setPlayers] = useState([
    { playerId: 'me', username: name, isCreator: isCreator, hand: [], hasUnoDeclared: false, reaction: 'none' },
  ])
  const [started, setStarted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canStart = isCreator && players.length >= 1

  useEffect(() => {
    if (!roomCode) return

    const init = async () => {
      // Si ya tenemos playerId de la URL (vino de CreateRoom), no necesitamos unirse de nuevo
      if (playerIdFromUrl) {
        try {
          const data = await getGameState(roomCode, playerIdFromUrl)
          if (data.ok && data.players) {
            setPlayerId(playerIdFromUrl)
            setPlayers(data.players.map((p: any) => ({
              playerId: p.playerId,
              username: p.username,
              isCreator: p.isCreator,
              hand: [],
              hasUnoDeclared: p.hasUnoDeclared,
              reaction: p.reaction,
            })))
          }
        } catch {
          // Ignorar errores iniciales
        }
        return
      }

      const pid = `p-${Math.random().toString(36).slice(2, 9)}`
      setPlayerId(pid)

      try {
        const res = await joinRoom(roomCode, pid, name)
        if (res.ok) {
          setPlayers(res.players || [])
        } else {
          setError(res.error || 'No se pudo unirse a la sala')
        }
      } catch (err: any) {
        setError(err.message || 'No se pudo unirse a la sala')
      }
    }

    init()

    // Polling del lobby para ver quién se une
    const interval = setInterval(async () => {
      if (!playerId) return
      try {
        const data = await getGameState(roomCode, playerId)
        if (data.ok && data.players) {
          setPlayers(data.players.map((p: any) => ({
            playerId: p.playerId,
            username: p.username,
            isCreator: p.isCreator,
            hand: [],
            hasUnoDeclared: p.hasUnoDeclared,
            reaction: p.reaction,
          })))
        }
      } catch {
        // Ignorar errores de polling en el lobby
      }
    }, 3000)

    return () => clearInterval(interval)
  }, [roomCode, name, playerIdFromUrl])

  const handleStartGame = async () => {
    if (!isCreator || !playerId) return

    try {
      const res = await fetch(`${process.env.NODE_ENV === "development" ? "http://localhost:3000" : ""}/api/rooms/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: roomCode, playerId }),
      })
      const data = await res.json()
      if (!data.ok) {
        setError(data.error || 'No se pudo iniciar la partida')
        return
      }
      setStarted(true)
      navigate(`/juego?room=${roomCode}&host=true&name=${name}&playerId=${playerId}`)
    } catch (err: any) {
      setError(err.message || 'No se pudo iniciar la partida')
    }
  }

  return (
    <Lobby
      players={players}
      currentUserId={playerId || 'me'}
      onStartGame={handleStartGame}
      canStart={canStart && !started}
      roomCode={roomCode}
      isStarted={started}
      error={error}
    />
  )
}
