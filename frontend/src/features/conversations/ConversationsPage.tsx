import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
} from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/Button'
import { RealtimeClient } from '@/lib/realtime'
import { ConversationSidebar } from './components/ConversationSidebar'
import { NewConversationDialog } from './components/NewConversationDialog'
import {
  ConversationRequestError,
  conversationsPath,
  conversationTitle,
  listConversations,
  listWorkspacePeople,
  startConversation,
  type Conversation,
  type WorkspacePeople,
} from './conversationsApi'

export type ConversationsPageProps = {
  workspaceId: string
  conversationId?: string
  Thread?: ComponentType<{
    workspaceId: string
    channelId: string
    canPost: boolean
  }>
}
type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'unavailable'

export function ConversationsPage({
  workspaceId,
  conversationId,
  Thread,
}: ConversationsPageProps) {
  const navigate = useNavigate()
  const [people, setPeople] = useState<WorkspacePeople | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [state, setState] = useState<LoadState>('loading')
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<HTMLElement | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [pending, setPending] = useState(false)
  // Unread state lasts for this page visit; read receipts are not stored.
  const [unread, setUnread] = useState<ReadonlySet<string>>(() => new Set())
  const openConversation = useRef(conversationId)
  const lifecycle = useRef<AbortController | null>(null)
  const request = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const selected = conversations.find((item) => item.id === conversationId)

  if (conversationId && unread.has(conversationId)) {
    const next = new Set(unread)
    next.delete(conversationId)
    setUnread(next)
  }
  useEffect(() => {
    openConversation.current = conversationId
  }, [conversationId])

  const accessError = useCallback((reason: unknown) => {
    if (
      !(reason instanceof ConversationRequestError) ||
      ![401, 404].includes(reason.status)
    )
      return false
    request.current?.abort()
    setPeople(null)
    setConversations([])
    setDialog(null)
    setPending(false)
    setState(reason.status === 401 ? 'unauthorized' : 'unavailable')
    setError(
      reason.status === 401
        ? 'Sign in to view your direct messages.'
        : 'This workspace is no longer available to you.',
    )
    return true
  }, [])

  const refresh = useCallback(async () => {
    if (!lifecycle.current || lifecycle.current.signal.aborted) return false
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const signal = controller.signal
    try {
      const [currentPeople, items] = await Promise.all([
        listWorkspacePeople(workspaceId, signal),
        listConversations(workspaceId, signal),
      ])
      if (signal.aborted) return false
      setPeople(currentPeople)
      setConversations(items)
      setState('ready')
      setError('')
      return true
    } catch (reason) {
      if (signal.aborted || accessError(reason)) return false
      setState('error')
      setError('We could not load your conversations. Please try again.')
      return false
    }
  }, [workspaceId, accessError])

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    void Promise.resolve().then(() => refresh())
    const client = new RealtimeClient({
      onReady: () => void refresh(),
      onState: (value) => {
        if (value === 'closed' && !controller.signal.aborted) void refresh()
      },
      onEvent: (event) => {
        if (event.payload.workspace_id !== workspaceId) return
        // Conversations share channel storage, so a new one invalidates the
        // same list event for every participant.
        if (event.type === 'channel.list_changed') void refresh()
        if (event.type !== 'conversation.activity') return
        const id = event.payload.conversation_id
        if (
          typeof id === 'string' &&
          event.payload.from_me !== true &&
          id !== openConversation.current
        )
          setUnread((current) => new Set(current).add(id))
        void refresh()
      },
    })
    client.start()
    const focus = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      request.current?.abort()
      client.stop()
      window.removeEventListener('focus', focus)
    }
  }, [refresh, workspaceId])

  async function start(userIds: string[]) {
    const signal = lifecycle.current?.signal
    if (pending || !signal || signal.aborted) return
    setPending(true)
    setDialogError('')
    try {
      const conversation = await startConversation(workspaceId, userIds, signal)
      if (signal.aborted) return
      setDialog(null)
      await refresh()
      if (!signal.aborted)
        navigate(conversationsPath(workspaceId, conversation.id))
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof ConversationRequestError && reason.status === 401) {
        accessError(reason)
        return
      }
      setDialogError(
        reason instanceof ConversationRequestError && reason.status === 404
          ? 'Someone you chose is no longer in this workspace.'
          : 'We could not start the conversation. Please try again.',
      )
      void refresh()
    } finally {
      if (!signal.aborted) setPending(false)
    }
  }

  const workspaceName = people?.workspaceName ?? 'Direct messages'
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line px-6 py-5">
        <nav
          aria-label="Workspace navigation"
          className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4"
        >
          <Link
            to="/app/workspaces"
            className="min-h-11 content-center font-semibold text-accent-text"
          >
            All workspaces
          </Link>
          <div className="flex flex-wrap gap-5 text-sm font-semibold text-accent-text">
            <Link
              to={`/app/workspaces/${encodeURIComponent(workspaceId)}/channels`}
              className="min-h-11 content-center"
            >
              Channels
            </Link>
            <Link to="/profile" className="min-h-11 content-center">
              My profile
            </Link>
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8 sm:py-12">
        <div className="mb-8">
          <p className="text-xs font-semibold tracking-widest text-accent-text">
            DIRECT MESSAGES
          </p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="mt-3 font-display text-3xl font-bold wrap-anywhere sm:text-4xl"
          >
            {workspaceName}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Private conversations with one person or a small group.
          </p>
        </div>
        <p
          role="status"
          aria-label="Conversation updates"
          className="mb-4 text-sm text-muted"
        >
          {state === 'loading' ? 'Loading conversations…' : ''}
        </p>
        {error && (
          <p
            role="alert"
            className="mb-5 rounded-xl border border-line p-4 text-sm leading-relaxed"
          >
            {error}
          </p>
        )}
        {state === 'unauthorized' && (
          <Link to="/login" className="font-semibold text-accent-text">
            Sign in
          </Link>
        )}
        {state === 'unavailable' && (
          <Link to="/app/workspaces" className="font-semibold text-accent-text">
            Back to workspaces
          </Link>
        )}
        {state === 'error' && (
          <Button
            type="button"
            variant="primary"
            onClick={() => void refresh()}
          >
            Try again
          </Button>
        )}
        {state === 'ready' && people && (
          <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-[17rem_minmax(0,1fr)]">
            <aside className="min-w-0 border-b border-line p-4 sm:p-6 md:border-r md:border-b-0">
              <h2 className="font-semibold">Conversations</h2>
              <Button
                type="button"
                variant="primary"
                disabled={pending}
                className="mt-3 w-full"
                onClick={(event) => {
                  setDialogError('')
                  setDialog(event.currentTarget)
                }}
              >
                New message
              </Button>
              <ConversationSidebar
                workspaceId={workspaceId}
                conversationId={conversationId}
                currentUserId={people.currentUserId}
                conversations={conversations}
                unread={unread}
              />
            </aside>
            <section
              aria-label="Selected conversation"
              className="min-w-0 p-6 sm:p-8 md:min-h-80"
            >
              {selected ? (
                <>
                  <h2 className="font-display text-2xl font-bold wrap-anywhere">
                    {conversationTitle(selected, people.currentUserId)}
                  </h2>
                  <p className="mt-2 text-sm text-muted">
                    {selected.type === 'group'
                      ? `Group conversation with ${selected.members.length} people.`
                      : 'Direct message. Only the two of you can see it.'}
                  </p>
                  {Thread && (
                    <Thread
                      key={selected.id}
                      workspaceId={workspaceId}
                      channelId={selected.id}
                      canPost
                    />
                  )}
                </>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-bold">
                    {conversationId
                      ? 'Conversation unavailable'
                      : 'Talk one-on-one'}
                  </h2>
                  <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted">
                    {conversationId
                      ? 'This conversation is no longer available to you. Select another one from the list.'
                      : 'Select a conversation, or start a new message with one person or a small group.'}
                  </p>
                </>
              )}
            </section>
          </div>
        )}
      </main>
      {dialog && people && (
        <NewConversationDialog
          people={people.members.filter(
            (member) => member.user_id !== people.currentUserId,
          )}
          pending={pending}
          error={dialogError}
          returnFocus={dialog}
          onCancel={() => setDialog(null)}
          onSubmit={(userIds) => void start(userIds)}
        />
      )}
    </div>
  )
}
