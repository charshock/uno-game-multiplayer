import React from 'react'
import type { Card } from '../shared/types'

interface DeckPileProps {
  count: number
  label: string
  onClick?: () => void
  highlight?: boolean
}

export const DeckPile: React.FC<DeckPileProps> = ({ count, label, onClick, highlight = false }) => {
  const base = 'relative aspect-[2/3] w-[88px] h-[132px] bg-[#121519] border border-[rgba(255,255,255,0.08)] rounded-[10px] flex items-center justify-center overflow-hidden cursor-pointer transition-all duration-150'
  const turnCls = highlight ? 'outline-2 outline-[#3B82F6] outline-offset-1 scale-[1.02]' : ''

  return (
    <button className={`${base} ${turnCls}`} disabled={!onClick} onClick={onClick} aria-label={label}>
      <div className="absolute inset-0 opacity-5 bg-[radial-gradient(circle,_rgba(255,255,255,0.02)_0%_,transparent_70%)]" />
      <span className="label-xs text-[#6B7280] rotate-[-15deg]">{label}</span>
      <span className="label-xs font-bold text-white">{count}</span>
    </button>
  )
}
