import { useEffect, useRef, useState } from 'react'
import type { ReactionsStore } from './reactionsStore'
import type { ReactorPage } from './reactionsApi'

export type ReactionMembersProps = {
  store: ReactionsStore
  messageId: string
  emoji: string
  revision: number
  compact?: boolean
}

export function ReactionMembers({
  store,
  messageId,
  emoji,
  revision,
  compact = false,
}: ReactionMembersProps) {
  const [page, setPage] = useState<ReactorPage>({
    items: [],
    next_cursor: null,
  })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const load = useRef<(after?: string) => void>(() => {})
  useEffect(() => {
    const lifecycle = new AbortController()
    let current: AbortController | undefined
    load.current = (after) => {
      current?.abort()
      const request = new AbortController()
      current = request
      setLoading(true)
      setError('')
      void store
        .users(messageId, emoji, request.signal, after)
        .then((result) => {
          if (request.signal.aborted || lifecycle.signal.aborted) return
          setPage((previous) => ({
            items: after
              ? [
                  ...new Map(
                    [...previous.items, ...result.items].map((item) => [
                      item.user_id,
                      item,
                    ]),
                  ).values(),
                ]
              : result.items,
            next_cursor: result.next_cursor,
          }))
        })
        .catch(() => {
          if (!request.signal.aborted && !lifecycle.signal.aborted)
            setError('We could not load people who reacted.')
        })
        .finally(() => {
          if (!request.signal.aborted && !lifecycle.signal.aborted)
            setLoading(false)
        })
    }
    load.current()
    return () => {
      lifecycle.abort()
      current?.abort()
    }
  }, [store, messageId, emoji, revision])
  return (
    <div className="text-sm">
      {loading && <p role="status">Loading people…</p>}
      {error ? (
        <>
          <p role="alert">{error}</p>
          {!compact && (
            <button
              type="button"
              className="min-h-11 font-semibold text-accent-text"
              onClick={() => load.current()}
            >
              Retry people
            </button>
          )}
        </>
      ) : (
        <>
          {page.items.some((person) => person.reacted_at === null) && (
            <p className="mb-2 text-muted">
              Reaction time unavailable for historical reactions.
            </p>
          )}
          <ul className="space-y-1 wrap-anywhere">
            {page.items.map((person) => (
              <li key={person.user_id}>{person.display_name}</li>
            ))}
          </ul>
        </>
      )}
      {!loading && !error && !page.items.length && <p>No reactions yet.</p>}
      {page.next_cursor &&
        (compact ? (
          <p>More people — open View reactions.</p>
        ) : (
          <button
            type="button"
            disabled={loading}
            className="min-h-11 font-semibold text-accent-text disabled:opacity-60"
            onClick={() => load.current(page.next_cursor ?? undefined)}
          >
            Load more people
          </button>
        ))}
    </div>
  )
}
