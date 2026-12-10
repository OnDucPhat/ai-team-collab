import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { LoginPage } from '@/features/auth/LoginPage'
import {
  getDefaultWorkspace,
  workspacePath,
} from '@/features/workspaces/workspacePreferences'

export function WorkspaceLoginRoute() {
  const navigate = useNavigate()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    controller.current = new AbortController()
    return () => controller.current?.abort()
  }, [])
  async function signedIn() {
    const signal = controller.current?.signal
    if (!signal || signal.aborted) return
    try {
      const id = await getDefaultWorkspace(signal)
      if (!signal.aborted)
        navigate(id ? workspacePath(id) : '/app/workspaces', { replace: true })
    } catch {
      if (!signal.aborted) navigate('/app/workspaces', { replace: true })
    }
  }
  return <LoginPage onSignedIn={signedIn} />
}
