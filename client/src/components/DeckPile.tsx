import React from 'react'
import type { Card } from '../../shared/types'

interface DeckPileProps {
  count: number
  label: string
  onClick?: () => void
  highlight?: boolean
}

export const DeckPile: React.FC<DeckPileProps> = ({ count, label, onClick, highlight = false }) => {
  const base = 'rounded-xl border-2 p-1 flex flex-col items-center justify-center min-w-[72px] min-h-[96px] shadow-sm cursor-pointer transition-all duration-200'
  const turnCls = highlight
    ? 'outline-4 outline-indigo-500 outline-offset-2 bg-indigo-50 scale-105'
    : 'bg-slate-100 border-slate-300'

  return (
    <button className={`${base} ${turnCls}`} disabled={!onClick} onClick={onClick} aria-label={label}>
      <div className="text-xs font-semibold text-slate-600 uppercase tracking-wider">{label}</div>
      <div className="mt-2 text-2xl font-bold text-slate-800">{count}</div>
    </button>
  )
}
