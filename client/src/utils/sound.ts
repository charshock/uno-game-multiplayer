/**
 * Sistema de sonidos del juego UNO.
 * Usa Web Audio API para tonos generados (sin dependencias externas) y
 * etiquetas <audio> opcionales para efectos de archivo si se proveen URLs.
 */

type SoundName = 'click' | 'playCard' | 'win'

let audioCtx: AudioContext | null = null

const ensureCtx = () => {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)()
  }
  return audioCtx
}

/** Reanuda el contexto de audio tras una interacción del usuario. */
export const resumeAudio = () => {
  const ctx = ensureCtx()
  if (ctx.state === 'suspended') ctx.resume()
}

/**
 * Reproduce un tono generado con Web Audio API.
 * @param name - 'click', 'playCard' o 'win'
 */
export const playSound = (name: SoundName) => {
  try {
    const ctx = ensureCtx()
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)

    if (name === 'click') {
      osc.type = 'square'
      osc.frequency.setValueAtTime(600, now)
      osc.frequency.exponentialRampToValueAtTime(150, now + 0.06)
      gain.gain.setValueAtTime(0.1, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06)
      osc.start(now)
      osc.stop(now + 0.06)
    } else if (name === 'playCard') {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(900, now)
      osc.frequency.linearRampToValueAtTime(1200, now + 0.08)
      gain.gain.setValueAtTime(0.12, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14)
      osc.start(now)
      osc.stop(now + 0.14)
    } else if (name === 'win') {
      const notes = [523.25, 659.25, 783.99, 1046.5]
      notes.forEach((freq, i) => {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        o.connect(g)
        g.connect(ctx.destination)
        const t = now + i * 0.12
        o.type = 'triangle'
        o.frequency.setValueAtTime(freq, t)
        g.gain.setValueAtTime(0.15, t)
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.35)
        o.start(t)
        o.stop(t + 0.35)
      })
    }
  } catch {
    // Web Audio no disponible en este entorno; silencioso
  }
}

/**
 * Reproduce un efecto desde una URL de audio (opcional).
 * @param url - URL del archivo de audio
 */
export const playAudioFile = (url: string) => {
  try {
    const audio = new Audio(url)
    audio.volume = 0.6
    audio.play().catch(() => {
      // Autoplay bloqueado o archivo no disponible
    })
  } catch {
    // silencioso
  }
}
