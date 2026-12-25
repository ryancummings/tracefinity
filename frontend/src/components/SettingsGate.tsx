'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { getAuthStatus } from '@/lib/api'
import { startSettingsSync } from '@/lib/settingsSync'

const AUTH_PAGES = ['/login', '/setup']
// a slow or missing server must not keep the page away; the local copy will do
const MAX_WAIT_MS = 2_500

/**
 * Holds pages back until saved settings have arrived, so a new photo or bin
 * never starts from another device's old values.
 */
export function SettingsGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { data: status } = useQuery({ queryKey: ['auth-status'], queryFn: getAuthStatus, staleTime: 30_000, retry: false })
  const signedIn = status !== undefined && (status.mode !== 'native' || status.authenticated)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setReady(true), MAX_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!signedIn) return
    const sync = startSettingsSync()
    void sync.ready.then(() => setReady(true))
    return sync.stop
  }, [signedIn])

  return ready || AUTH_PAGES.includes(pathname) ? <>{children}</> : null
}
