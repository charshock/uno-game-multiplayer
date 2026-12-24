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

### Fase 6: Rediseño UI/UX Uno Social (cambio de alcance)
- Aplicar design tokens (paleta oscura, tipografía Inter, radios, acentos) — Edge
- Implementar componente UnoCard reutilizable (ratio 2/3, borde 2.5px, rotación alternada) — Edge + Junior Dev
- Rediseñar vista Lobby (menú principal) y mesa de juego — Edge + Junior Dev
- Extender plan de QA con casos de UI/UX del rediseño y re-ejecutar pruebas — Scout
- Supervisión técnica: verificar que no afecte APIs ni despliegue en Vercel — Atlas

## Tareas delegadas por agente
- Atlas: Arquitectura técnica, Vercel, CI/CD, supervisión del rediseño (sin cambios de backend)
- Edge: Frontend React, componentes UI, sistema de cartas, rediseño visual completo
- Rhea: Diseño del sistema (salas, estado, reglas UNO)
- Aegis: Seguridad (códigos de sala, validación)
- Scout: Plan de pruebas, extensión QA con casos de UI/UX del rediseño
- Rowena: Cronograma y coordinación
- Junior Dev: Soporte de implementación, componentes UI visuales del rediseño
- Vera: Documentación de despliegue

## Estado del rediseño Uno Social
| Agente | Estado | Entrega | Bloqueos |
|--------|--------|---------|----------|
| Atlas | Completado (0 horas) | Supervisión técnica aprobada; no hay cambios de backend | Ninguno |
| Edge | Completado | Rediseño visual implementado, build OK | Ninguno |
| Junior Dev | Completado | Componentes UI (UnoCard, UnoButton, UnoToggle, UnoInput), tokens, sonidos, vistas; push a GitHub | Ninguno |
| Scout | Pendiente | Extender plan QA, 45 pruebas + 4 E2E; ~3 días laborables | Espera confirmación de que el rediseño está listo para probar |

## Dependencias del rediseño
- Scout depende de Edge y Junior Dev: componentes rediseñados listos para probar (ya entregados).
- Scout depende de Atlas: confirmación de que APIs y reglas no cambiaron (ya confirmado).
- No hay dependencias de backend: el rediseño es puramente visual y no afecta los 9 endpoints ni shared/rules.ts ni shared/types.ts.
- El despliegue en Vercel no se ve afectado: no cambia la estructura del cliente.