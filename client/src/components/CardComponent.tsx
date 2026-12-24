import React from 'react'
import type { Card, CardColor, CardValue } from '../shared/types'
import { colorToTailwind, valueLabel } from '../utils/cardUtils'

interface CardProps {
  card: Card
  selected?: boolean
  playable?: boolean
  onClick?: () => void
  highlightTurn?: boolean
}

export const CardComponent: React.FC<CardProps> = ({
  card,
  selected = false,
  playable = false,
  onClick,
  highlightTurn = false,
}) => {
  const base = 'rounded-xl border-2 p-2 transition-all duration-200 flex flex-col items-center justify-center min-w-[72px] min-h-[96px] shadow-sm cursor-pointer'
  const colorCls = colorToTailwind(card.color)
  const selectedCls = selected ? 'ring-4 ring-indigo-400 scale-105 z-10' : ''
  const turnCls = highlightTurn ? 'outline-4 outline-indigo-500 outline-offset-2' : ''
  const hoverCls = playable ? 'hover:scale-105 hover:shadow-md hover:border-indigo-500' : 'opacity-60 cursor-not-allowed'

  return (
    <button
      className={`${base} ${colorCls} ${selectedCls} ${turnCls} ${hoverCls}`}
      disabled={!onClick || !playable}
      onClick={onClick}
      aria-label={`Carta ${valueLabel(card.value)} de ${card.color}`}
    >
      <div className="text-xs font-bold uppercase opacity-90">{valueLabel(card.value)}</div>
      <div className="mt-1 text-lg">{card.color === 'wild' ? '★' : '●'}</div>
    </button>
  )
}
