# Arquitectura Técnica - UNO Multiplayer

## Stack tecnológico

| Capa | Tecnología | Propósito |
|------|-----------|-----------|
| Frontend | React 18 + Vite + Tailwind CSS | Interfaz de usuario, componentes de juego, lobby, tablero |
| Backend | Vercel Serverless Functions (Node.js) | API de salas, estado del juego, autenticación ligera |
| Estado en tiempo real | Upstash Redis | Sincronización de partidas, turnos, códigos de sala |
| Despliegue | Vercel | Hosting, CI/CD, dominio |

## Estructura de carpetas

```
uno-game/
├── client/                 # Frontend React + Vite
│   ├── src/
│   │   ├── components/     # Cartas, tablero, lobby, reacciones
│   │   ├── pages/          # Inicio, crear sala, unirse, juego, CPU
│   │   ├── hooks/          # Lógica de juego, WebSocket/SSE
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

## Flujo del juego

1. Usuario ingresa nombre de usuario en pantalla de inicio
2. Puede: crear sala, unirse a sala (código compartido), o jugar vs CPU
3. Si crea sala: recibe un código para compartir
4. El creador inicia el juego cuando decide que pasó suficiente tiempo
5. Durante el juego: reglas UNO originales, dirección de juego visible, resaltado de turno
6. Si un jugador con 1 carta no dice UNO: otros pueden reaccionar con risa (pantalla completa)
7. Otras reacciones durante el juego: menos invasivas

## Configuración de Vercel (vercel.json)

```json
{
  "version": 2,
  "builds": [
    { "src": "client/package.json", "use": "@vercel/static-build" },
    { "src": "server/api/*.js", "use": "@vercel/node" }
  ],
  "routes": [
    { "src": "/(.*)", "dest": "/client/index.html" }
  ],
  "env": {
    "UPSTASH_REDIS_REST_URL": "@upstash_redis_rest_url",
    "UPSTASH_REDIS_REST_TOKEN": "@upstash_redis_rest_token"
  }
}
```

## Próximos pasos para cada agente

- **Atlas:** Revisar y aprobar esta arquitectura, configurar CI/CD en Vercel
- **Edge:** Implementar frontend siguiendo esta estructura
- **Rhea:** Implementar lógica de salas y reglas UNO en shared/
- **Aegis:** Validar seguridad de códigos de sala y autenticación
- **Scout:** Crear plan de pruebas basado en esta arquitectura
- **Junior Dev:** Implementar componentes base siguiendo esta estructura
- **Rowena:** Crear cronograma basado en estas entregas
- **Vera:** Documentar despliegue en Vercel usando esta configuración