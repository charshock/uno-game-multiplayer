import React from 'react'

export type UnoCardColor = 'red' | 'blue' | 'yellow' | 'green' | 'black'
export type UnoCardValue = string

interface UnoCardProps {
  color: UnoCardColor
  value: UnoCardValue
  disabled?: boolean
  onClick?: () => void
  rotationDeg?: number
  size?: 'sm' | 'md'
}

const COLOR_CLASSES: Record<UnoCardColor, string> = {
  red: 'bg-[#D94848] text-white border-[#D94848]',
  blue: 'bg-[#3B73E6] text-white border-[#3B73E6]',
  yellow: 'bg-[#EAB308] text-[#0A0D12] border-[#EAB308]',
  green: 'bg-[#059669] text-white border-[#059669]',
  black: 'bg-[#0B0D10] text-white border-[#0B0D10]',
}

export const UnoCard: React.FC<UnoCardProps> = ({
  color,
  value,
  disabled = false,
  onClick,
  rotationDeg = 0,
  size = 'md',
}) => {
  const centerSize = size === 'md' ? 'text-xl' : 'text-lg'
  const cornerSize = 'text-xs'
  const rotate = rotationDeg !== 0 ? `rotate(${rotationDeg}deg)` : 'rotate(0deg)'
  const colorCls = COLOR_CLASSES[color]

  return (
    <button
      className={`uno-card ${colorCls} ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'} transition-transform duration-150 ease-out`}
      style={{
        transform: rotationDeg !== 0 ? rotate : undefined,
      }}
      disabled={disabled || !onClick}
      onClick={onClick}
      aria-label={`Carta ${value} de ${color}`}
    >
      <div className={`uno-card-corner top-4 left-5 ${color === 'yellow' ? 'text-[#0A0D12]' : 'text-white'}`}>
        {value}
      </div>
      <div className={`uno-card-value-center ${centerSize} ${color === 'yellow' ? 'text-[#0A0D12]' : 'text-white'}`}>
        {value}
      </div>
      <div
        className={`uno-card-corner bottom-4 right-5 ${color === 'yellow' ? 'text-[#0A0D12]' : 'text-white'}`}
        style={{
          transform: 'rotate(180deg)',
        }}
      >
        {value}
      </div>
    </button>
  )
}
