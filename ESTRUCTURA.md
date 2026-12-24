# Estructura del Proyecto UNO Multiplayer

```
uno-game/
├── client/                 # Frontend React + Vite
│   ├── src/
│   │   ├── components/     # Cartas, tablero, lobby, reacciones
│   │   ├── pages/          # Login, crear sala, unirse, juego, CPU
│   │   ├── hooks/          # Lógica de juego, WebSocket
│   │   ├── styles/         # Tailwind, estilos custom
│   │   ├── utils/          # Reglas UNO, baraja
│   │   └── App.jsx
│   ├── public/
│   ├── package.json
│   └── vite.config.js
├── server/                 # Vercel Serverless Functions
│   ├── api/
│   │   ├── rooms/          # Crear/unirse a salas
│   │   ├── game/           # Estado del juego, turnos
│   │   └── auth/           # Validación de usuarios
│   └── package.json
├── shared/                 # Tipos compartidos, reglas UNO
├── vercel.json             # Configuración Vercel
├── package.json
└── README.md
```

## Stack tecnológico recomendado
- Frontend: React 18 + Vite + Tailwind CSS
- Backend: Vercel Serverless Functions + Upstash Redis (estado en tiempo real)
- Despliegue: Vercel