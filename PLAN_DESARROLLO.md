# Plan de Desarrollo - UNO Multiplayer

## Fases

### Fase 1: Setup y Arquitectura (Semana 1)
- Configurar repositorio y estructura de carpetas
- Definir stack tecnológico (Atlas + Edge)
- Configurar Vercel y variables de entorno
- Diseñar esquema de datos (salas, jugadores, partidas)

### Fase 2: Frontend - Pantallas Base (Semana 2)
- Pantalla de inicio (nombre de usuario, crear/unirse/jugar vs CPU)
- Lobby de sala con lista de jugadores
- Tablero de juego con cartas
- Sistema de dirección de juego

### Fase 3: Lógica de Juego UNO (Semana 3)
- Reglas del juego UNO (cartas, efectos, dirección)
- Sistema de turnos
- Botón UNO y sistema de reacciones (risa)
- Detección de jugador con 1 carta

### Fase 4: Multiplayer y Tiempo Real (Semana 4)
- Creación y unión a salas con código
- Sincronización de estado entre jugadores
- Indicador de turno activo
- Resaltado de bordes y mazo del jugador en turno

### Fase 5: Pruebas y Despliegue (Semana 5)
- Pruebas QA (Scout)
- Revisión de seguridad (Aegis)
- Despliegue en Vercel
- Documentación

## Tareas delegadas por agente
- Atlas: Arquitectura técnica, Vercel, CI/CD
- Edge: Frontend React, componentes UI, sistema de cartas
- Rhea: Diseño del sistema (salas, estado, reglas UNO)
- Aegis: Seguridad (códigos de sala, validación)
- Scout: Plan de pruebas
- Rowena: Cronograma y coordinación
- Junior Dev: Soporte de implementación
- Vera: Documentación de despliegue