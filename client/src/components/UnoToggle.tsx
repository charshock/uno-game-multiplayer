import React, { useState } from 'react'

export interface UnoToggleProps {
  label: string
  description: string
  checked?: boolean
  onChange?: (checked: boolean) => void
  icon?: React.ReactNode
}

export const UnoToggle: React.FC<UnoToggleProps> = ({
  label,
  description,
  checked = false,
  onChange,
  icon,
}) => {
  const [isChecked, setIsChecked] = useState(checked)
  const handleChange = () => {
    const next = !isChecked
    setIsChecked(next)
    onChange?.(next)
  }

  return (
    <div className="flex items-center justify-between gap-3 bg-[#16191E] rounded-[12px] border border-[rgba(255,255,255,0.08)] p-3">
      <div className="flex items-center gap-3">
        {icon && <div className="w-6 h-6 rounded bg-[#22D3EE] flex items-center justify-center text-[0.6rem]">{icon}</div>}
        <div>
          <div className="font-display text-[0.85rem] text-white">{label}</div>
          <div className="label-xs text-[#D1D5DB]">{description}</div>
        </div>
      </div>
      <button
        onClick={handleChange}
        className="relative w-[44px] h-[24px] rounded-full bg-[#121519] border border-[rgba(255,255,255,0.08)] transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
        aria-checked={isChecked}
        role="switch"
      >
        <span
          className={`absolute w-[18px] h-[18px] rounded-full bg-white transition-transform duration-200 ${
            isChecked ? 'translate-x-[20px]' : 'translate-x-[3px]'
          } top-[3px] left-[3px]`}
          aria-hidden="true"
        />
      </button>
    </div>
  )
}
