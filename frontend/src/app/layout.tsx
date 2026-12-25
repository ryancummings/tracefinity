'use client'

import './globals.css'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { HelpCircle, Settings } from 'lucide-react'
import { SettingsGate } from '@/components/SettingsGate'
import { ThemeToggle } from '@/components/ThemeToggle'
import { GuidedTour } from '@/components/GuidedTour'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { IconButton } from '@/components/IconButton'
import { AccountMenu } from '@/components/AccountMenu'
import { AuthGate } from '@/components/AuthGate'
import { activateFocusedDeleteButton } from '@/hooks/useDeleteShortcut'

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const [queryClient] = useState(() => new QueryClient())
  const [showHelp, setShowHelp] = useState(false)
  const pathname = usePathname()

  useEffect(() => {
    window.addEventListener('keydown', activateFocusedDeleteButton, true)
    return () => window.removeEventListener('keydown', activateFocusedDeleteButton, true)
  }, [])

  const isFullBleed = pathname === '/trace' || /^\/(trace|tools|bins|stations)\/|\/sketch\//.test(pathname)

  return (
    <html lang="en">
      <head>
        <title>Tracefinity</title>
        <meta name="description" content="Generate gridfinity bins from photos of tools" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      </head>
      <body className="bg-base text-text-primary min-h-screen">
        <QueryClientProvider client={queryClient}>
          <AuthGate>
            <header className="app-header sticky top-0 z-50 h-header bg-header text-header-text">
              <div className="flex h-full items-center justify-between px-4">
                <Link href="/" className="flex flex-shrink-0 items-center gap-2.5 rounded text-lg font-bold">
                  <img src="/favicon.svg" alt="" className="h-7 w-7" />
                  Tracefinity
                </Link>
                <div className="flex items-center gap-0.5">
                  <ThemeToggle />
                  <IconButton onClick={() => setShowHelp(true)} title="How it works">
                    <HelpCircle className="h-5 w-5" />
                  </IconButton>
                  <Link href="/settings" title="Settings" aria-label="Settings" className="btn-icon">
                    <Settings className="h-5 w-5" />
                  </Link>
                  <div id="account-slot">
                    <AccountMenu />
                  </div>
                </div>
              </div>
            </header>
            <main className={isFullBleed ? '' : 'px-4 py-4 sm:px-6'}>
              <ErrorBoundary>
                <SettingsGate>{children}</SettingsGate>
              </ErrorBoundary>
            </main>
            <GuidedTour open={showHelp} onClose={() => setShowHelp(false)} />
          </AuthGate>
        </QueryClientProvider>
      </body>
    </html>
  )
}
