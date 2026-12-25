import React from 'react'
import type { CardColor, CardValue } from '../shared/types'
import { cardSymbol } from '../utils/cardUtils'

export type UnoCardColor = 'red' | 'blue' | 'yellow' | 'green' | 'black'
export type UnoCardValue = CardValue

interface UnoCardProps {
  color: UnoCardColor
  value: UnoCardValue
  disabled?: boolean
  onClick?: () => void
  rotationDeg?: number
  size?: 'sm' | 'md'
  className?: string
}

const COLOR_CLASSES: Record<UnoCardColor, string> = {
  red: 'bg-[#D94848] text-white border-[#D94848]',
  blue: 'bg-[#3B73E6] text-white border-[#3B73E6]',
  yellow: 'bg-[#EAB308] text-[#0A0D12] border-[#EAB308]',
  green: 'bg-[#059669] text-white border-[#059669]',
  black: 'bg-[#0B0D10] text-white border-[#0B0D10]',
}

const COLOR_NAMES: Record<UnoCardColor, string> = {
  red: 'Rojo', blue: 'Azul', yellow: 'Amarillo', green: 'Verde', black: 'Negro',
}

export const UnoCard: React.FC<UnoCardProps> = ({
  color,
  value,
  disabled = false,
  onClick,
  rotationDeg = 0,
  size = 'md',
  className,
}) => {
  const symbol = cardSymbol(value)
  const centerSize = size === 'md' ? 'text-xl' : 'text-lg'
  const cornerSize = 'text-xs'
  const rotate = rotationDeg !== 0 ? `rotate(${rotationDeg}deg)` : 'rotate(0deg)'
  const colorCls = COLOR_CLASSES[color]
  const isYellow = color === 'yellow'
  const cornerText = isYellow ? 'text-[#0A0D12]' : 'text-white'

  return (
    <button
      className={`uno-card ${colorCls} ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'} transition-transform duration-150 ease-out ${className || ''}`}
      style={{
        transform: rotationDeg !== 0 ? rotate : undefined,
      }}
      disabled={disabled || !onClick}
      onClick={onClick}
      aria-label={`Carta ${symbol} de ${COLOR_NAMES[color]}`}
    >
      <div className={`uno-card-corner top-4 left-5 ${cornerText}`}>
        {symbol}
      </div>
      <div className={`uno-card-value-center ${centerSize} ${cornerText}`}>
        {symbol}
      </div>
      <div
        className={`uno-card-corner bottom-4 right-5 ${cornerText}`}
        style={{
          transform: 'rotate(180deg)',
        }}
      >
        {symbol}
      </div>
    </button>
  )
}
