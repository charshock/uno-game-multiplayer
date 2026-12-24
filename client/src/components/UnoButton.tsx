import React from 'react'

export interface UnoButtonProps {
  children: React.ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary'
  disabled?: boolean
  className?: string
}

export const UnoButton: React.FC<UnoButtonProps> = ({
  children,
  onClick,
  variant = 'primary',
  disabled = false,
  className = '',
}) => {
  const base = 'font-display rounded-[12px] px-4 py-3 transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed'
  const primaryCls = 'bg-[#3B82F6] text-white hover:bg-[#2563eb]'
  const secondaryCls = 'bg-[#16191E] border border-[rgba(255,255,255,0.08)] text-white hover:bg-[#1F2229]'

  return (
    <button
      className={`${base} ${variant === 'primary' ? primaryCls : secondaryCls} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
