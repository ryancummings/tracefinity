'use client'

import { AlertTriangle, Info, CheckCircle, XCircle } from 'lucide-react'
import { ReactNode } from 'react'

interface Props {
  variant?: 'error' | 'warning' | 'info' | 'success'
  children: ReactNode
  className?: string
}

const variants = {
  error: { container: 'bg-danger-soft border-danger-line', icon: 'text-danger', Icon: XCircle },
  warning: { container: 'bg-warning-soft border-warning-line', icon: 'text-warning', Icon: AlertTriangle },
  info: { container: 'bg-info-soft border-info-line', icon: 'text-info', Icon: Info },
  success: { container: 'bg-success-soft border-success-line', icon: 'text-success', Icon: CheckCircle },
}

export function Alert({ variant = 'info', children, className = '' }: Props) {
  const { container, icon, Icon } = variants[variant]

  return (
    <div className={`flex items-start gap-2.5 rounded-lg border p-3 ${container} ${className}`}>
      <Icon className={`mt-0.5 h-4 w-4 flex-shrink-0 ${icon}`} />
      <div className="text-xs text-text-primary">{children}</div>
    </div>
  )
}
