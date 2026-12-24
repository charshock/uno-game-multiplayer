import React from 'react'
import type { Card } from '../shared/types'
import { colorToTailwind } from '../utils/cardUtils'

interface TopCardProps {
  card: Card
  highlight?: boolean
}

export const TopCard: React.FC<TopCardProps> = ({ card, highlight = false }) => {
  const cls = `rounded-xl border-2 p-2 flex flex-col items-center justify-center min-w-[72px] min-h-[96px] shadow-sm transition-all duration-200 ${colorToTailwind(card.color)} ${
    highlight ? 'outline-4 outline-indigo-500 outline-offset-2 scale-105' : ''
  }`

  return (
    <div className={cls} aria-label={`Carta de descarte: ${card.color} ${card.value}`}>
      <div className="text-xs font-bold uppercase opacity-90">{card.value}</div>
      <div className="mt-1 text-lg">{card.color === 'wild' ? '★' : '●'}</div>
    </div>
  )
}
