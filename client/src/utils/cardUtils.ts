import type { CardColor } from '../shared/types'

export const colorToTailwind = (color: CardColor) => {
  switch (color) {
    case 'red': return 'bg-red-500 border-red-600 text-white'
    case 'yellow': return 'bg-yellow-400 border-yellow-500 text-slate-900'
    case 'green': return 'bg-green-500 border-green-600 text-white'
    case 'blue': return 'bg-blue-500 border-blue-600 text-white'
    case 'wild': return 'bg-slate-800 border-slate-700 text-white'
    default: return 'bg-slate-200 border-slate-300 text-slate-700'
  }
}

export const valueLabel = (value: string) => {
  const map: Record<string, string> = {
    skip: 'Saltar', reverse: 'Reversa', draw2: '+2',
    wild: 'Cambiar color', wildDraw4: '+4 Cambiar color',
  }
  return map[value] ?? value
}
