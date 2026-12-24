import React from 'react'

export interface UnoInputProps {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  error?: string
}

export const UnoInput: React.FC<UnoInputProps> = ({
  label,
  value,
  onChange,
  placeholder,
  disabled = false,
  error,
}) => {
  return (
    <div className="space-y-2">
      <label className="block label-xs text-[#D1D5DB]">{label}</label>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full h-[48px] rounded-[12px] bg-[#090B0E] border border-[rgba(255,255,255,0.08)] px-4 text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6] disabled:opacity-50 disabled:cursor-not-allowed"
      />
      {error && <span className="label-xs text-[#D94848]">{error}</span>}
    </div>
  )
}
