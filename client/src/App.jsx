import React from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'

import Home from './pages/Home'
import CreateRoom from './pages/CreateRoom'
import JoinRoom from './pages/JoinRoom'
import Lobby from './pages/Lobby'
import Game from './pages/Game'

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/crear-sala" element={<CreateRoom />} />
          <Route path="/unirse" element={<JoinRoom />} />
          <Route path="/lobby" element={<Lobby />} />
          <Route path="/juego" element={<Game />} />
        </Routes>
      </div>
    </BrowserRouter>
  )
}
