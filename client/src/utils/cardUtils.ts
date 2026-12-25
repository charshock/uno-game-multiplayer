import type { CardColor, CardValue } from '../shared/types'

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

/* Símbolos UNO claros para la UI. Nunca se muestra texto crudo como
   "DRAW2", "WILD", "SKIP" o "REVERSE": solo dígitos y símbolos/iconos. */
export const cardSymbol = (value: CardValue): string => {
  const symbols: Record<CardValue, string> = {
    '0': '0', '1': '1', '2': '2', '3': '3', '4': '4',
    '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
    skip: '↷', reverse: '↩', draw2: '+2',
    wild: '★', wildDraw4: '+4★',
  }
  return symbols[value]
}
