import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/Button'
import { cn } from '@/lib/cn'
import { RealtimeClient } from '@/lib/realtime'
import { ChannelDialog } from './components/ChannelDialog'
import { ChannelHeader } from './components/ChannelHeader'
import { ChannelMembersDialog } from './components/ChannelMembersDialog'
import {
  archiveChannel,
  ChannelRequestError,
  channelsPath,
  createChannel,
  listChannels,
  renameChannel,
  updateChannelTopic,
  type Channel,
} from './channelsApi'

type ChannelWorkspace = {
  id: string
  name: string
  canCreatePrivate: boolean
}

export type ChannelsPageProps = {
  workspaceId: string
  channelId?: string
  loadWorkspace: (signal: AbortSignal) => Promise<ChannelWorkspace>
  Conversation?: ComponentType<{ workspaceId: string; channelId: string }>
  Switcher: ComponentType<{
    workspace: { id: string; name: string }
    onUnauthorized: () => void
  }>
  headerAccessory?: ReactNode
}
type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'unavailable'
type DialogState = {
  mode: 'create' | 'rename' | 'archive' | 'topic' | 'members'
  channel?: Channel
  trigger: HTMLElement
}

export function ChannelsPage({
  workspaceId,
  channelId,
  loadWorkspace,
  Switcher,
  Conversation,
  headerAccessory,
}: ChannelsPageProps) {
  const navigate = useNavigate()
  const [workspace, setWorkspace] = useState<ChannelWorkspace | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [state, setState] = useState<LoadState>('loading')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [pending, setPending] = useState(false)
  const [connection, setConnection] = useState('Connecting')
  const lifecycle = useRef<AbortController | null>(null)
  const actionContext = useRef<AbortController | null>(null)
  const request = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  const socket = useRef<RealtimeClient | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusAfterSave = useRef<HTMLElement | null>(null)
  const selected = channels.find((channel) => channel.id === channelId)

  useEffect(() => {
    if (pending || !focusAfterSave.current) return
    const target = focusAfterSave.current
    focusAfterSave.current = null
    if (target.isConnected) target.focus()
    else heading.current?.focus()
  }, [pending])

  const accessError = useCallback((reason: unknown) => {
    if (
      !(reason instanceof ChannelRequestError) ||
      ![401, 404].includes(reason.status)
    )
      return false
    lifecycle.current?.abort()
    actionContext.current?.abort()
    request.current?.abort()
    submitting.current = false
    setPending(false)
    setChannels([])
    setWorkspace(null)
    setDialog(null)
    setNotice('')
    setState(reason.status === 401 ? 'unauthorized' : 'unavailable')
    setError(
      reason.status === 401
        ? 'Sign in to view workspace channels.'
        : 'This workspace is no longer available to you.',
    )
    socket.current?.stop()
    return true
  }, [])
  const unauthorized = useCallback(() => {
    accessError(new ChannelRequestError(401))
  }, [accessError])

  const refresh = useCallback(
    async (success = '', feedback = '', actionSignal?: AbortSignal) => {
      if (!lifecycle.current || lifecycle.current.signal.aborted) return
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      const signal = controller.signal
      try {
        const [currentWorkspace, items] = await Promise.all([
          loadWorkspace(signal),
          listChannels(workspaceId, signal),
        ])
        if (
          signal.aborted ||
          lifecycle.current.signal.aborted ||
          actionSignal?.aborted
        )
          return
        setWorkspace(currentWorkspace)
        setChannels(items)
        setState('ready')
        setError(feedback)
        setNotice(success)
        setDialog((current) =>
          current?.channel &&
          !items.some(
            (item) =>
              item.id === current.channel?.id &&
              (current.mode === 'members' || item.can_manage),
          )
            ? null
            : current,
        )
        return true
      } catch (reason) {
        if (
          signal.aborted ||
          lifecycle.current.signal.aborted ||
          actionSignal?.aborted ||
          accessError(reason)
        )
          return
        setChannels([])
        setState('error')
        setDialog(null)
        setError(
          success
            ? 'Your change was saved, but we could not refresh the channel list. Try again to see the latest channels.'
            : feedback || 'We could not load your channels. Please try again.',
        )
        setNotice(success)
        return false
      }
    },
    [workspaceId, loadWorkspace, accessError],
  )

  const membersAccessError = useCallback(
    (reason: ChannelRequestError) => {
      if (reason.status === 401) accessError(reason)
      else {
        setDialog(null)
        void refresh(
          '',
          'This channel or your permissions changed. Review the updated channel list.',
        )
      }
    },
    [accessError, refresh],
  )

  useEffect(() => {
    const controller = new AbortController()
    actionContext.current = controller
    focusAfterSave.current = null
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return
      setDialog(null)
      setDialogError('')
      submitting.current = false
      setPending(false)
    })
    return () => controller.abort()
  }, [channelId])

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    submitting.current = false
    void Promise.resolve().then(() => refresh())
    const client = new RealtimeClient({
      onState: (value) => {
        setConnection(
          value === 'connected'
            ? 'Connected'
            : value === 'reconnecting'
              ? 'Reconnecting'
              : value === 'closed'
                ? 'Offline'
                : 'Connecting',
        )
        // A terminal socket close can signal session revocation. Confirm with
        // REST before retaining any workspace data, even during a pending write.
        if (value === 'closed' && !controller.signal.aborted) void refresh()
      },
      onReady: () => {
        if (!submitting.current) void refresh()
      },
      onEvent: (event) => {
        if (
          event.type === 'channel.list_changed' &&
          event.payload.workspace_id === workspaceId &&
          !submitting.current
        )
          void refresh()
      },
    })
    socket.current = client
    client.start()
    const focus = () => {
      if (!submitting.current && document.visibilityState === 'visible')
        void refresh()
    }
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      request.current?.abort()
      client.stop()
      window.removeEventListener('focus', focus)
    }
  }, [refresh, workspaceId])

  function open(
    mode: DialogState['mode'],
    trigger: HTMLElement,
    channel?: Channel,
  ) {
    setDialogError('')
    setDialog({ mode, trigger, channel })
  }

  async function save(name: string, visibility: Channel['visibility']) {
    const signal = actionContext.current?.signal
    if (
      !dialog ||
      dialog.mode === 'members' ||
      submitting.current ||
      !signal ||
      signal.aborted
    )
      return
    submitting.current = true
    focusAfterSave.current = dialog.trigger
    request.current?.abort()
    setPending(true)
    setDialogError('')
    setError('')
    const target = dialog.channel
    const mode = dialog.mode
    try {
      const result =
        mode === 'create'
          ? await createChannel(workspaceId, name, visibility, signal)
          : mode === 'rename' && target
            ? await renameChannel(workspaceId, target.id, name, signal)
            : mode === 'topic' && target
              ? await updateChannelTopic(
                  workspaceId,
                  target.id,
                  name || null,
                  signal,
                )
              : await archiveChannel(workspaceId, target!.id, signal)
      if (signal.aborted) return
      if (mode === 'create' || mode === 'archive')
        focusAfterSave.current = heading.current
      setDialog(null)
      if (mode === 'create') navigate(channelsPath(workspaceId, result.id))
      if (mode === 'archive' && target?.id === channelId)
        navigate(channelsPath(workspaceId), { replace: true })
      await refresh(
        mode === 'create'
          ? 'Channel created.'
          : mode === 'rename'
            ? 'Channel renamed.'
            : mode === 'topic'
              ? 'Channel topic updated.'
              : 'Channel archived.',
        '',
        signal,
      )
      if (!signal.aborted && (mode === 'create' || mode === 'archive'))
        heading.current?.focus()
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof ChannelRequestError && reason.status === 401) {
        accessError(reason)
        return
      }
      if (
        reason instanceof ChannelRequestError &&
        reason.status === 409 &&
        reason.detail !== 'Channel is archived.' &&
        (mode === 'rename' || mode === 'create')
      ) {
        focusAfterSave.current = null
        setDialogError(
          'This name is already in use. Choose another channel name.',
        )
        await refresh('', '', signal)
        return
      }
      if (reason instanceof ChannelRequestError && reason.status === 422) {
        focusAfterSave.current = null
        setDialogError(
          mode === 'topic'
            ? 'Use up to 250 characters without line breaks or control characters.'
            : 'Use 1â€“100 characters without tabs, newlines or control characters.',
        )
        await refresh('', '', signal)
        return
      }
      setDialog(null)
      await refresh(
        '',
        reason instanceof ChannelRequestError &&
          [403, 404, 409].includes(reason.status)
          ? 'This channel or your permissions changed. Review the updated channel list.'
          : 'We could not confirm the change. Check the refreshed list before trying again.',
        signal,
      )
    } finally {
      if (!signal.aborted) {
        submitting.current = false
        setPending(false)
      }
    }
  }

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
          {workspace && (
            <Switcher workspace={workspace} onUnauthorized={unauthorized} />
          )}
          <div className="flex flex-wrap items-center gap-5 text-sm font-semibold text-accent-text">
            {workspace && (
              <Link
                to={`/app/workspaces/${encodeURIComponent(workspaceId)}/members`}
                className="min-h-11 content-center"
              >
                View members
              </Link>
            )}
            <Link to="/profile" className="min-h-11 content-center">
              My profile
            </Link>
            {headerAccessory}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8 sm:py-12">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-widest text-accent-text">
              WORKSPACE CHANNELS
            </p>
            <h1
              ref={heading}
              tabIndex={-1}
              className="mt-3 font-display text-3xl font-bold wrap-anywhere sm:text-4xl"
            >
              {workspace?.name ?? 'Channels'}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              A place for every conversation.
            </p>
          </div>
          {workspace && (
            <p
              role="status"
              aria-label="Connection status"
              className="rounded-full border border-line px-3 py-2 text-xs text-muted"
            >
              {connection}
            </p>
          )}
        </div>
        <p
          role="status"
          aria-label="Channel updates"
          className="mb-4 text-sm text-muted"
        >
          {state === 'loading' ? 'Loading channelsâ€¦' : notice}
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
            onClick={() => void refresh(notice)}
          >
            Try again
          </Button>
        )}
        {state === 'ready' && (
          <div className="grid rounded-2xl border border-line md:grid-cols-[17rem_minmax(0,1fr)]">
            <aside className="border-b border-line p-4 sm:p-6 md:border-r md:border-b-0">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold">Channels</h2>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void refresh()}
                  className="min-h-11 text-xs font-semibold text-accent-text disabled:opacity-60"
                >
                  Refresh channels
                </button>
              </div>
              <Button
                type="button"
                variant="primary"
                disabled={pending}
                className="mt-3 w-full"
                onClick={(event) => open('create', event.currentTarget)}
              >
                Create channel
              </Button>
              <nav aria-label="Channels" className="mt-5">
                {channels.length === 0 ? (
                  <p className="py-4 text-sm text-muted">No channels yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {channels.map((channel) => (
                      <li key={channel.id}>
                        <Link
                          to={channelsPath(workspaceId, channel.id)}
                          aria-current={
                            channelId === channel.id ? 'page' : undefined
                          }
                          className={cn(
                            'flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-periwinkle/20',
                            channelId === channel.id &&
                              'bg-periwinkle/30 font-semibold',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className="text-lg text-accent-text"
                          >
                            #
                          </span>
                          <span className="min-w-0 wrap-anywhere">
                            {channel.name}
                          </span>
                          {channel.visibility === 'private' && (
                            <span className="ml-auto text-xs text-muted">
                              Private
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </nav>
            </aside>
            <section
              aria-label="Selected channel"
              className="min-w-0 p-6 sm:p-8 md:min-h-80"
            >
              {selected ? (
                <>
                  <ChannelHeader
                    key={`${selected.id}:${selected.can_manage}`}
                    channel={selected}
                    pending={pending}
                    onAction={(action, trigger) =>
                      open(action, trigger, selected)
                    }
                  />
                  {Conversation && (
                    <Conversation
                      key={selected.id}
                      workspaceId={workspaceId}
                      channelId={selected.id}
                    />
                  )}
                </>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-bold">
                    {channelId ? 'Channel unavailable' : 'Your team, organized'}
                  </h2>
                  <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted">
                    {channelId
                      ? 'This channel is no longer available to you. Select another channel from the sidebar.'
                      : 'Select a channel from the sidebar, or create one for a project, a topic or your team.'}
                  </p>
                </>
              )}
            </section>
          </div>
        )}
      </main>
      {dialog?.mode === 'members' &&
        selected &&
        selected.id === dialog.channel?.id && (
          <ChannelMembersDialog
            workspaceId={workspaceId}
            channel={selected}
            returnFocus={dialog.trigger}
            onClose={() => setDialog(null)}
            onAccessError={membersAccessError}
          />
        )}
      {dialog &&
        dialog.mode !== 'members' &&
        (!dialog.channel || dialog.channel.id === channelId) && (
          <ChannelDialog
            mode={dialog.mode}
            channel={dialog.channel}
            canCreatePrivate={workspace?.canCreatePrivate ?? false}
            pending={pending}
            error={dialogError}
            returnFocus={dialog.trigger}
            onCancel={() => setDialog(null)}
            onSubmit={(name, visibility) => void save(name, visibility)}
          />
        )}
    </div>
  )
}
