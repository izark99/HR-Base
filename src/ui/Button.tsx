import type { ButtonHTMLAttributes, ReactNode } from 'react'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  /** md = 40 px, sm = 32 px. These are the only two sizes. */
  size?: 'md' | 'sm'
  variant?: 'default' | 'primary' | 'ghost' | 'danger'
  icon?: ReactNode
}

export function Button({ size = 'md', variant = 'default', icon, children, type = 'button', ...rest }: ButtonProps) {
  const cls = ['btn', size === 'sm' ? 'sm' : '', variant === 'primary' ? 'primary' : '', variant === 'ghost' ? 'ghost' : '', variant === 'danger' ? 'danger' : ''].filter(Boolean).join(' ')
  return (
    <button type={type} className={cls} {...rest}>
      {icon}
      {children}
    </button>
  )
}
