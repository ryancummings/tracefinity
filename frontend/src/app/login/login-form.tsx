'use client'

import { FormEvent, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert } from '@/components/Alert'
import { ApiError, getAuthStatus, login, loginTwoFactor, navigation } from '@/lib/api'

const inputClass = 'field mt-1 h-11 w-full px-3 text-sm font-normal'

export default function LoginForm({ returnTo = '/' }: { returnTo?: string }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pendingToken, setPendingToken] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getAuthStatus()
      .then((status) => {
        if (status.mode !== 'native' || status.authenticated) {
          if (returnTo === '/') router.replace('/')
          else navigation.afterLogin(returnTo)
        }
        else if (status.setup_required) router.replace('/setup')
      })
      .catch(() => {})
  }, [router, returnTo])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (pendingToken) {
        await loginTwoFactor(pendingToken, code)
        navigation.afterLogin(returnTo)
        return
      }
      const result = await login(email, password)
      if (result.pending && result.pending_token) {
        setPendingToken(result.pending_token)
        return
      }
      navigation.afterLogin(returnTo)
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && pendingToken) {
        setError(err.message)
        // an expired or exhausted pending token means starting over; a wrong
        // code leaves the token usable, so stay on the code step
        if (err.code === 'pending_login_invalid') {
          setPendingToken(null)
          setCode('')
        }
      } else {
        setError(err instanceof ApiError ? err.message : 'login failed')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-sm mx-auto mt-16">
      <div className="panel rounded-lg p-6">
        <h1 className="mb-1 text-xl font-semibold">Log in</h1>
        <p className="text-xs text-text-secondary mb-4">
          {pendingToken
            ? 'Enter a code from your authenticator app, or a backup code.'
            : 'Sign in to your Tracefinity account.'}
        </p>
        {error && (
          <div className="mb-3">
            <Alert variant="error">{error}</Alert>
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          {pendingToken ? (
            <label className="block text-xs font-medium">
              Two-factor code
              <input
                className={inputClass}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                autoComplete="one-time-code"
                autoFocus
              />
            </label>
          ) : (
            <>
              <label className="block text-xs font-medium">
                Email
                <input
                  className={inputClass}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label className="block text-xs font-medium">
                Password
                <input
                  className={inputClass}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
            </>
          )}
          <button type="submit" disabled={busy} className="btn-primary h-11 w-full text-sm">
            {pendingToken ? 'Verify' : 'Log in'}
          </button>
        </form>
      </div>
    </div>
  )
}
