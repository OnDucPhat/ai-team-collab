import { useEffect, useRef, useState } from 'react'
import {
  getDefaultWorkspace,
  setDefaultWorkspace,
} from './workspacePreferences'
import { WorkspaceRequestError } from './workspacesApi'

export function useWorkspaceDefault(onUnauthorized: () => void) {
  const [defaultId, setDefaultId] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const controller = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    getDefaultWorkspace(current.signal).then(
      (id) => {
        if (current.signal.aborted) return
        setDefaultId(id)
        setLoaded(true)
      },
      (reason: unknown) => {
        if (current.signal.aborted) return
        if (reason instanceof WorkspaceRequestError && reason.status === 401)
          onUnauthorized()
        else setError("We couldn't load your default workspace. Try again.")
      },
    )
    return () => current.abort()
  }, [attempt, onUnauthorized])
  async function select(id: string | null) {
    const signal = controller.current?.signal
    if (!signal || signal.aborted || submitting.current || !loaded) return false
    submitting.current = true
    setPending(true)
    setError('')
    try {
      const confirmed = await setDefaultWorkspace(id, signal)
      if (signal.aborted) return false
      if (confirmed !== id)
        throw new Error('Default workspace was not confirmed')
      setDefaultId(confirmed)
      return true
    } catch (reason) {
      if (signal.aborted) return false
      if (reason instanceof WorkspaceRequestError && reason.status === 401)
        onUnauthorized()
      else {
        setLoaded(false)
        setError(
          "We couldn't confirm your default workspace. Reload it before trying again.",
        )
      }
      return false
    } finally {
      if (!signal.aborted) {
        setPending(false)
        submitting.current = false
      }
    }
  }
  function retry() {
    setPending(false)
    setDefaultId(null)
    setLoaded(false)
    setError('')
    submitting.current = false
    setAttempt((value) => value + 1)
  }
  return {
    defaultId,
    loaded,
    disabled: !loaded || pending,
    pending,
    error,
    retry,
    select,
  }
}
