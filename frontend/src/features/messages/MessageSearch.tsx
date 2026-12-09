import { useEffect, useRef, useState } from 'react'
import { MessageItem } from './MessageItem'
import { findMessages, MessageRequestError, type Message } from './messagesApi'
import {
  applyVersion,
  noVersions,
  type MessageVersions,
} from './messageVersions'

export type MessageSearchProps = {
  workspaceId: string
  channelId: string
  onOpen: (message: Message) => void | Promise<void>
  onRevoke: () => void
  members?: { user_id: string; display_name: string }[]
  onSuggestTask?: (messageId: string, trigger: HTMLButtonElement) => void
  versions?: MessageVersions
}

export function MessageSearch({
  workspaceId,
  channelId,
  onOpen,
  onRevoke,
  members,
  onSuggestTask,
  versions = noVersions,
}: MessageSearchProps) {
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [authorId, setAuthorId] = useState('')
  const [since, setSince] = useState('')
  const [until, setUntil] = useState('')
  const [items, setItems] = useState<Message[]>([])
  const [before, setBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const request = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      request.current?.abort()
    }
  }, [])
  function clear() {
    request.current?.abort()
    setItems([])
    setQuery('')
    setDraft('')
    setAuthorId('')
    setSince('')
    setUntil('')
    setBefore(null)
    setSearched(false)
    setLoading(false)
    setError('')
  }
  async function search(q: string, older?: string) {
    q = q.trim()
    if (!q || [...q].length > 200) {
      setError('Enter 1 to 200 characters to search.')
      return
    }
    const sinceIso = since ? new Date(since).toISOString() : undefined
    const untilIso = until ? new Date(until).toISOString() : undefined
    if (sinceIso && untilIso && sinceIso > untilIso) {
      setError('The start date must not be after the end date.')
      return
    }
    request.current?.abort()
    const current = new AbortController()
    request.current = current
    setLoading(true)
    setError('')
    setQuery(q)
    if (!older) {
      setItems([])
      setBefore(null)
      setSearched(false)
    }
    try {
      const page = await findMessages(workspaceId, channelId, current.signal, {
        q,
        before: older,
        authorId: authorId || undefined,
        since: sinceIso,
        until: untilIso,
      })
      if (current.signal.aborted) return
      setItems((previous) => [
        ...new Map(
          [...(older ? previous : []), ...page.items].map((item) => [
            item.id,
            item,
          ]),
        ).values(),
      ])
      setBefore(page.next_before)
      setSearched(true)
    } catch (reason) {
      if (current.signal.aborted) return
      if (
        older &&
        reason instanceof MessageRequestError &&
        reason.status === 404
      ) {
        void search(q)
        return
      }
      if (
        reason instanceof MessageRequestError &&
        [401, 403, 404].includes(reason.status)
      ) {
        clear()
        onRevoke()
      } else
        setError('We could not search messages. Retry search to try again.')
    } finally {
      if (!current.signal.aborted) setLoading(false)
    }
  }
  const visible = items
    .map((item) => applyVersion(item, versions.get(item.id)))
    .filter((item) => !item.deleted_at)
  return (
    <section
      aria-label="Search this conversation"
      className="my-4 border-y border-line py-4"
    >
      <form
        role="search"
        aria-label="Channel messages"
        className="grid grid-cols-1 gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void search(draft)
        }}
      >
        <label className="text-sm font-semibold">
          Search this channel
          <input
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="mt-2 block min-h-11 w-full rounded-lg border border-line bg-paper px-3 font-normal"
          />
        </label>
        <fieldset className="flex min-w-0 flex-wrap items-end gap-3">
          <legend className="sr-only">Search filters</legend>
          {members && members.length > 0 && (
            <label className="min-w-0 flex-1 basis-48 text-sm font-semibold">
              From
              <select
                value={authorId}
                onChange={(event) => setAuthorId(event.target.value)}
                className="mt-2 block min-h-11 w-full rounded-lg border border-line bg-paper px-3 font-normal"
              >
                <option value="">Anyone</option>
                {members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="min-w-0 flex-1 basis-48 text-sm font-semibold">
            After
            <input
              type="datetime-local"
              value={since}
              onChange={(event) => setSince(event.target.value)}
              className="mt-2 block min-h-11 w-full rounded-lg border border-line bg-paper px-3 font-normal"
            />
          </label>
          <label className="min-w-0 flex-1 basis-48 text-sm font-semibold">
            Before
            <input
              type="datetime-local"
              value={until}
              onChange={(event) => setUntil(event.target.value)}
              className="mt-2 block min-h-11 w-full rounded-lg border border-line bg-paper px-3 font-normal"
            />
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="submit"
            disabled={loading}
            className="min-h-11 font-semibold text-accent-text disabled:opacity-60"
          >
            Search messages
          </button>
          <button
            type="button"
            onClick={clear}
            className="min-h-11 text-sm text-muted"
          >
            Clear search
          </button>
        </div>
      </form>
      {loading && (
        <p role="status" className="py-3 text-sm text-muted">
          Searching…
        </p>
      )}
      {error && (
        <div className="py-3 text-sm">
          <p role="alert">{error}</p>
          <button
            type="button"
            disabled={loading || opening}
            onClick={() =>
              void search(
                query || draft,
                items.length ? (before ?? undefined) : undefined,
              )
            }
            className="min-h-11 font-semibold text-accent-text"
          >
            Retry search
          </button>
        </div>
      )}
      {searched && !loading && visible.length === 0 && (
        <p className="py-3 text-sm text-muted">No matching messages.</p>
      )}
      {visible.length > 0 && (
        <div
          aria-label="Search results"
          className="mt-4 max-h-80 space-y-3 overflow-y-auto"
        >
          {visible.map((item) => (
            <div key={item.id}>
              <MessageItem message={item} onSuggestTask={onSuggestTask} />
              <button
                type="button"
                disabled={opening}
                className="min-h-11 text-sm font-semibold text-accent-text"
                onClick={async () => {
                  setOpening(true)
                  setError('')
                  try {
                    await onOpen(item)
                  } catch {
                    if (mounted.current)
                      setError(
                        'We could not open this message. Try opening it again.',
                      )
                  } finally {
                    if (mounted.current) setOpening(false)
                  }
                }}
              >
                Open message{item.parent_message_id ? ' reply' : ''}
              </button>
            </div>
          ))}
        </div>
      )}
      {before && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void search(query, before)}
          className="min-h-11 text-sm font-semibold text-accent-text"
        >
          More matches
        </button>
      )}
    </section>
  )
}
