import React from 'react'
import type { Card } from '../shared/types'
import { UnoCard } from './UnoCard'

interface TopCardProps {
  card: Card
  highlight?: boolean
}

export const TopCard: React.FC<TopCardProps> = ({ card, highlight = false }) => {
  const cls = highlight ? 'scale-[1.05] shadow-lg shadow-blue-500/20' : ''

  return (
    <div className={`relative aspect-[2/3] w-[72px] h-[96px] ${cls}`}>
      <UnoCard
        color={card.color as 'red' | 'blue' | 'yellow' | 'green' | 'black'}
        value={card.value}
        rotationDeg={0}
        size="md"
        disabled
      />
    </div>
  )
}
