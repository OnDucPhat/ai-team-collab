import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button } from '@/components/Button'
import type { MentionCandidate } from './messagesApi'

export type MessageComposerProps = {
  kind: 'Message' | 'Reply'
  draft: string
  sending: boolean
  unavailable?: boolean
  canPost: boolean
  postingReason?: string
  inputRef: RefObject<HTMLTextAreaElement>
  mentionCandidates?: readonly MentionCandidate[]
  onDraft: (value: string) => void
  onSend: () => void
}

export function MessageComposer({
  kind,
  draft,
  sending,
  unavailable = false,
  canPost,
  postingReason,
  inputRef,
  mentionCandidates,
  onDraft,
  onSend,
}: MessageComposerProps) {
  const id = `${kind.toLowerCase()}-composer`
  const help = `${kind.toLowerCase()}-help`
  const listId = `${id}-mentions`
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const anchor = useRef(0)
  const caretTarget = useRef<number | null>(null)

  const matches = useMemo(() => {
    if (!mentionCandidates || !open) return []
    const needle = query.toLowerCase()
    return mentionCandidates
      .filter((candidate) =>
        candidate.display_name.toLowerCase().includes(needle),
      )
      .slice(0, 8)
  }, [mentionCandidates, open, query])
  const visible = open && matches.length > 0

  useLayoutEffect(() => {
    const pos = caretTarget.current
    if (pos != null && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.setSelectionRange(pos, pos)
      caretTarget.current = null
    }
  }, [draft, inputRef])

  function close() {
    setOpen(false)
    setActive(0)
  }

  function detect(value: string, caret: number) {
    if (!mentionCandidates) return
    const upto = value.slice(0, caret)
    const at = upto.lastIndexOf('@')
    const token = upto.slice(at + 1)
    if (
      at === -1 ||
      (at > 0 && !/\s/.test(value[at - 1])) ||
      /\s/.test(token)
    ) {
      close()
      return
    }
    anchor.current = at
    setQuery(token)
    setActive(0)
    setOpen(true)
  }

  function choose(candidate: MentionCandidate) {
    const insert = `@${candidate.display_name} `
    const head = draft.slice(0, anchor.current)
    const tail = draft.slice(anchor.current + 1 + query.length)
    caretTarget.current = head.length + insert.length
    onDraft(`${head}${insert}${tail}`)
    close()
  }

  const optionId = (index: number) => `${listId}-option-${index}`

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (canPost && !unavailable && !sending) onSend()
      }}
      className="mt-4"
    >
      <label htmlFor={id} className="text-sm font-semibold">
        {kind}
      </label>
      <div className="relative">
        <textarea
          ref={inputRef}
          id={id}
          value={draft}
          disabled={unavailable || !canPost}
          readOnly={sending}
          rows={3}
          aria-describedby={help}
          role={mentionCandidates ? 'combobox' : undefined}
          aria-autocomplete={mentionCandidates ? 'list' : undefined}
          aria-expanded={mentionCandidates ? visible : undefined}
          aria-controls={mentionCandidates && visible ? listId : undefined}
          aria-activedescendant={visible ? optionId(active) : undefined}
          onChange={(event) => {
            onDraft(event.target.value)
            detect(event.target.value, event.target.selectionStart ?? 0)
          }}
          onClick={(event) =>
            detect(
              event.currentTarget.value,
              event.currentTarget.selectionStart ?? 0,
            )
          }
          onKeyUp={(event) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
              detect(
                event.currentTarget.value,
                event.currentTarget.selectionStart ?? 0,
              )
          }}
          onKeyDown={(event) => {
            if (visible) {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActive((index) => (index + 1) % matches.length)
                return
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActive(
                  (index) => (index - 1 + matches.length) % matches.length,
                )
                return
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault()
                choose(matches[active])
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                close()
                return
              }
            }
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              if (canPost && !unavailable && !sending) onSend()
            }
          }}
          className="mt-2 block w-full resize-y rounded-xl border border-muted bg-paper p-3 text-sm text-ink disabled:opacity-60"
        />
        {visible && (
          <ul
            role="listbox"
            id={listId}
            aria-label="Mention a member"
            className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-line bg-paper p-1 shadow-lg"
          >
            {matches.map((candidate, index) => (
              <li
                key={candidate.user_id}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => {
                  event.preventDefault()
                  choose(candidate)
                }}
                className={
                  index === active
                    ? 'cursor-pointer rounded-lg bg-message-highlight p-2 text-sm text-ink'
                    : 'cursor-pointer rounded-lg p-2 text-sm text-ink'
                }
              >
                {candidate.display_name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p id={help} className="text-xs text-muted">
          {!canPost && !unavailable ? (
            postingReason
          ) : (
            <>
              Enter to send · Shift+Enter for a new line · {[...draft].length}
              /5,000
            </>
          )}
        </p>
        <Button
          type="submit"
          variant="primary"
          disabled={
            sending ||
            unavailable ||
            !canPost ||
            !draft.trim() ||
            [...draft].length > 5000
          }
        >
          {sending
            ? kind === 'Reply'
              ? 'Sending reply…'
              : 'Sending…'
            : `Send ${kind.toLowerCase()}`}
        </Button>
      </div>
    </form>
  )
}
