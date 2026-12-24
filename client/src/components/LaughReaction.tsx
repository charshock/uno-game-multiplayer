import React, { useEffect } from 'react'

interface LaughReactionProps {
  visible: boolean
  targetUsername?: string
}

export const LaughReaction: React.FC<LaughReactionProps> = ({ visible, targetUsername }) => {
  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => {
      // El padre debe poner visible en false tras este lapso
    }, 2200)
    return () => clearTimeout(timer)
  }, [visible])

  if (!visible) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
      <div className="relative z-10 flex flex-col items-center gap-2 animate-bounce">
        <div className="text-8xl">😂</div>
        <div className="text-2xl font-bold text-slate-900 bg-white/90 backdrop-blur px-4 py-2 rounded-full shadow-lg border border-slate-200">
          ¡{targetUsername ? targetUsername + ' ' : ''}se rió!
        </div>
      </div>
      {/* Fondo de confeti simple */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        {[...Array(20)].map((_, i) => (
          <div
            key={i}
            className="absolute w-2 h-2 rounded-full bg-yellow-400 animate-[confetti_1s_ease-out_infinite]"
            style={{
              left: Math.random() * 100,
              top: Math.random() * 100,
              animationDelay: `${Math.random()}s`,
            }}
          />
        ))}
      </div>
    </div>
  )
}
