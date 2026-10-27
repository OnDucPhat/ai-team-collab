import { useCallback, useEffect, useRef, useState } from 'react'

// The server forgets nothing on its own, so a member who closes the tab or loses
// the connection mid-draft disappears here once their last signal is this old.
const TYPING_TTL = 6000
// Senders refresh well inside the TTL so a steady typist never flickers out.
const TYPING_REFRESH = 3000

export function useTypingMembers() {
  const [members, setMembers] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  )
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const stopped = useCallback((userId: string) => {
    clearTimeout(timers.current.get(userId))
    timers.current.delete(userId)
    setMembers((current) => {
      if (!current.has(userId)) return current
      const next = new Map(current)
      next.delete(userId)
      return next
    })
  }, [])

  const started = useCallback(
    (userId: string, name: string) => {
      clearTimeout(timers.current.get(userId))
      timers.current.set(
        userId,
        setTimeout(() => stopped(userId), TYPING_TTL),
      )
      setMembers((current) =>
        current.get(userId) === name
          ? current
          : new Map(current).set(userId, name),
      )
    },
    [stopped],
  )

  const clear = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current.clear()
    setMembers(new Map())
  }, [])

  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])

  return { names: [...members.values()], started, stopped, clear }
}

export function useTypingSignal(
  signal: (active: boolean) => void,
  draft: string,
) {
  const lastSent = useRef(0)
  useEffect(() => {
    const now = Date.now()
    if (draft.trim() && now - lastSent.current >= TYPING_REFRESH) {
      lastSent.current = now
      signal(true)
    } else if (!draft.trim() && lastSent.current) {
      lastSent.current = 0
      signal(false)
    }
  }, [signal, draft])
}
