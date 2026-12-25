'use client'

import { FormEvent, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert } from '@/components/Alert'
import { ApiError, getAuthStatus, navigation, setupAdmin } from '@/lib/api'

const inputClass = 'field mt-1 h-11 w-full px-3 text-sm font-normal'

export default function SetupPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getAuthStatus()
      .then((status) => {
        if (status.mode !== 'native') router.replace('/')
        else if (!status.setup_required) router.replace(status.authenticated ? '/' : '/login')
      })
      .catch(() => {})
  }, [router])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password !== confirm) {
      setError('passwords do not match')
      return
    }
    setBusy(true)
    try {
      await setupAdmin(email, password)
      navigation.toHome()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'setup failed')
      setBusy(false)
    }
  }

  return (
    <div className="max-w-sm mx-auto mt-16">
      <div className="panel rounded-lg p-6">
        <h1 className="mb-1 text-xl font-semibold">Welcome to Tracefinity</h1>
        <p className="text-xs text-text-secondary mb-4">
          Create the administrator account for this installation. Any existing data on this
          instance becomes yours.
        </p>
        {error && (
          <div className="mb-3">
            <Alert variant="error">{error}</Alert>
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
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
              placeholder="At least 8 characters"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          <label className="block text-xs font-medium">
            Confirm password
            <input
              className={inputClass}
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <button type="submit" disabled={busy} className="btn-primary h-11 w-full text-sm">
            Create administrator
          </button>
        </form>
      </div>
    </div>
  )
}
