import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/cn'
import { ReactionsContext } from './reactionsContext'
import type { ReactionsStore } from './reactionsStore'
import { ReactionDialog } from './ReactionDialog'
import { ReactionMembers } from './ReactionMembers'

const Picker = lazy(() =>
  import('./ReactionPicker').then((module) => ({
    default: module.ReactionPicker,
  })),
)
class PickerBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p role="alert">
        We could not load the emoji picker. Refresh the page to retry.
      </p>
    ) : (
      this.props.children
    )
  }
}

export type MessageReactionsProps = { messageId: string }

export function MessageReactions({ messageId }: MessageReactionsProps) {
  const store = useContext(ReactionsContext)
  return store ? <ReactionControls store={store} messageId={messageId} /> : null
}

function ReactionControls({
  store,
  messageId,
}: {
  store: ReactionsStore
  messageId: string
}) {
  const get = useCallback(() => store.get(messageId), [store, messageId])
  const state = useSyncExternalStore(store.subscribe, get)
  useEffect(() => store.watch(messageId), [store, messageId])
  const [picker, setPicker] = useState(false)
  const addTrigger = useRef<HTMLButtonElement>(null)
  const restorePickerFocus = useRef(false)
  const [members, setMembers] = useState(false)
  const [selected, setSelected] = useState('')
  const [hovered, setHovered] = useState<string | null>(null)
  const tooltip = useId()
  const disabled = state.loading || state.pending || Boolean(state.retry)
  const additionsBlocked = state.addBlockedUntil > 0
  const selectedEmoji = state.reactions.some((r) => r.emoji === selected)
    ? selected
    : state.reactions[0]?.emoji
  const closePicker = () => setPicker(false)
  useLayoutEffect(() => {
    if (!picker && !disabled && restorePickerFocus.current) {
      restorePickerFocus.current = false
      addTrigger.current?.focus()
    }
  }, [picker, disabled])
  return (
    <div className="mt-3">
      <div
        className="flex flex-wrap items-center gap-2"
        aria-label="Message reactions"
      >
        {state.reactions.map((reaction) => (
          <div
            key={reaction.emoji}
            className="relative"
            onMouseEnter={() => setHovered(reaction.emoji)}
            onMouseLeave={() => setHovered(null)}
          >
            <button
              type="button"
              disabled={
                disabled || (additionsBlocked && !reaction.reacted_by_me)
              }
              aria-label={`${reaction.emoji}: ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}`}
              aria-pressed={reaction.reacted_by_me}
              aria-describedby={
                hovered === reaction.emoji ? tooltip : undefined
              }
              onFocus={() => setHovered(reaction.emoji)}
              onBlur={() => setHovered(null)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && hovered) {
                  setHovered(null)
                  event.preventDefault()
                  event.stopPropagation()
                }
              }}
              onClick={() => {
                setHovered(null)
                void store.set(
                  messageId,
                  reaction.emoji,
                  !reaction.reacted_by_me,
                )
              }}
              className={cn(
                'min-h-11 rounded-full border border-muted px-3 text-sm disabled:opacity-60',
                reaction.reacted_by_me &&
                  'border-accent-text bg-periwinkle text-ink',
              )}
            >
              <span aria-hidden="true">
                {reaction.emoji} {reaction.count}
              </span>
            </button>
            {hovered === reaction.emoji && (
              <div
                role="tooltip"
                id={tooltip}
                className="absolute bottom-full left-0 z-10 mb-1 max-h-48 w-48 overflow-auto rounded-lg border border-muted bg-paper p-3 text-ink shadow-lg"
              >
                <ReactionMembers
                  store={store}
                  messageId={messageId}
                  emoji={reaction.emoji}
                  revision={state.revision}
                  compact
                />
              </div>
            )}
          </div>
        ))}
        <button
          type="button"
          ref={addTrigger}
          disabled={disabled || additionsBlocked}
          onClick={() => {
            setHovered(null)
            setPicker(true)
          }}
          className="min-h-11 rounded-full border border-muted px-3 text-sm font-semibold text-accent-text disabled:opacity-60"
        >
          Add reaction
        </button>
        {state.reactions.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setHovered(null)
              setMembers(true)
            }}
            className="min-h-11 px-1 text-sm font-semibold text-accent-text"
          >
            View reactions
          </button>
        )}
      </div>
      {state.pending && (
        <p role="status" className="mt-1 text-xs text-muted">
          Saving reaction…
        </p>
      )}
      {state.error && (
        <div className="mt-2 text-sm">
          <p role="alert">{state.error}</p>
          <button
            type="button"
            disabled={state.pending}
            onClick={() => {
              if (state.retry)
                void store.set(messageId, state.retry.emoji, state.retry.active)
              else store.refresh(messageId)
            }}
            className="min-h-11 font-semibold text-accent-text"
          >
            {state.retry ? 'Retry reaction' : 'Refresh reactions'}
          </button>
        </div>
      )}
      {picker && (
        <ReactionDialog title="Choose a reaction" onClose={closePicker}>
          <PickerBoundary>
            <Suspense fallback={<p role="status">Loading emoji picker…</p>}>
              <Picker
                onSelect={(emoji) => {
                  restorePickerFocus.current = true
                  setPicker(false)
                  void store.set(
                    messageId,
                    emoji,
                    !state.reactions.some(
                      (r) => r.emoji === emoji && r.reacted_by_me,
                    ),
                  )
                }}
              />
            </Suspense>
          </PickerBoundary>
        </ReactionDialog>
      )}
      {members && (
        <ReactionDialog
          title="Message reactions"
          onClose={() => setMembers(false)}
        >
          <div className="mb-3 flex flex-wrap gap-2">
            {state.reactions.map((r) => (
              <button
                type="button"
                key={r.emoji}
                aria-pressed={r.emoji === selectedEmoji}
                onClick={() => setSelected(r.emoji)}
                className={cn(
                  'min-h-11 rounded-full border border-muted px-3',
                  r.emoji === selectedEmoji &&
                    'border-accent-text bg-periwinkle',
                )}
              >
                {r.emoji} {r.count}
              </button>
            ))}
          </div>
          {selectedEmoji ? (
            <ReactionMembers
              key={selectedEmoji}
              store={store}
              messageId={messageId}
              emoji={selectedEmoji}
              revision={state.revision}
            />
          ) : (
            <p>No reactions yet.</p>
          )}
        </ReactionDialog>
      )}
    </div>
  )
}
