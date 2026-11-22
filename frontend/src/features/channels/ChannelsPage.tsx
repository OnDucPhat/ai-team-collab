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
import { ChannelHeader } from './components/ChannelHeader'
import { ChannelJoinPrompt } from './components/ChannelJoinPrompt'
import { ChannelMembersDialog } from './components/ChannelMembersDialog'
import { ChannelDialog } from './components/ChannelDialog'
import { ChannelOrganizationDialog } from './components/ChannelOrganizationDialog'
import { ChannelSidebar } from './components/ChannelSidebar'
import {
  archiveChannel,
  ChannelRequestError,
  channelsPath,
  createChannel,
  joinChannel,
  listChannels,
  organizeChannel,
  renameChannel,
  updateChannelTopic,
  type Channel,
  type LoadMemberCandidates,
} from './channelsApi'

type ChannelWorkspace = {
  id: string
  name: string
  canCreatePrivate: boolean
  canCreateAnnouncement: boolean
}

export type ChannelsPageProps = {
  workspaceId: string
  channelId?: string
  collapsed: ReadonlySet<string | null>
  onToggleCategory: (category: string | null) => void
  loadWorkspace: (signal: AbortSignal) => Promise<ChannelWorkspace>
  loadMemberCandidates: LoadMemberCandidates
  Conversation?: ComponentType<{
    workspaceId: string
    channelId: string
    canPost: boolean
    checkingPermissions: boolean
    announcement: boolean
    permissionRevision: number
    onPostingDenied: () => void
  }>
  Tasks?: ComponentType<{ workspaceId: string; channelId: string }>
  Switcher: ComponentType<{
    workspace: { id: string; name: string }
    onUnauthorized: () => void
  }>
  Notifications?: ComponentType<{
    workspaceId: string
    onUnauthorized: () => void
    revision: number
  }>
}
type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'unavailable'
type DialogState = {
  mode: 'create' | 'rename' | 'archive' | 'organize' | 'topic' | 'members'
  channel?: Channel
  trigger: HTMLElement
}

export function ChannelsPage({
  workspaceId,
  channelId,
  collapsed,
  onToggleCategory,
  loadWorkspace,
  loadMemberCandidates,
  Switcher,
  Conversation,
  Notifications,
  Tasks,
}: ChannelsPageProps) {
  const navigate = useNavigate()
  const [workspace, setWorkspace] = useState<ChannelWorkspace | null>(null)
  const [notificationRevision, setNotificationRevision] = useState(0)
  const [channels, setChannels] = useState<Channel[]>([])
  const [revoked, setRevoked] = useState<Set<string>>(() => new Set())
  const [browsing, setBrowsing] = useState(false)
  const memberships = useRef(new Set<string>())
  const [state, setState] = useState<LoadState>('loading')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [pending, setPending] = useState(false)
  const [joinError, setJoinError] = useState<{
    channelId: string
    message: string
  } | null>(null)
  const [connection, setConnection] = useState('Connecting')
  const [directUnread, setDirectUnread] = useState(false)
  const [permissionRevision, setPermissionRevision] = useState(0)
  const [permissionPending, setPermissionPending] = useState(true)
  const organizationRequest = useRef<{
    controller: AbortController
    channelId: string
  } | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const actionContext = useRef<AbortController | null>(null)
  const request = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  const socket = useRef<RealtimeClient | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusAfterSave = useRef<HTMLElement | null>(null)
  const focusAfterLeave = useRef(false)
  const selected = channels.find(
    (channel) => channel.id === channelId && !revoked.has(channel.id),
  )
  const [previousChannelId, setPreviousChannelId] = useState(channelId)
  if (previousChannelId !== channelId) {
    setPreviousChannelId(channelId)
    if (dialog?.mode === 'organize') {
      setDialog(null)
      setPending(false)
    }
  }

  useEffect(() => {
    if (!dialog && focusAfterLeave.current) {
      focusAfterLeave.current = false
      heading.current?.focus()
    }
  }, [dialog])

  useEffect(() => {
    const current = organizationRequest.current
    if (current && current.channelId !== channelId) {
      current.controller.abort()
      organizationRequest.current = null
      submitting.current = false
    }
  }, [channelId])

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
      setPermissionPending(true)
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
        const lost = new Set(
          [...memberships.current].filter(
            (id) => !items.some((item) => item.id === id && item.is_member),
          ),
        )
        memberships.current = new Set(
          items.filter((item) => item.is_member).map((item) => item.id),
        )
        setRevoked(
          (previous) =>
            new Set(
              [...previous, ...lost].filter(
                (id) => !memberships.current.has(id),
              ),
            ),
        )
        setChannels(items)
        setPermissionRevision((current) => current + 1)
        setPermissionPending(false)
        setState('ready')
        setError(feedback)
        setNotice(success)
        const organizing = organizationRequest.current
        if (
          organizing &&
          !items.some(
            (item) => item.id === organizing.channelId && item.can_manage,
          )
        ) {
          organizing.controller.abort()
          organizationRequest.current = null
          submitting.current = false
          setPending(false)
        }
        setDialog((current) =>
          current?.channel &&
          !items.some(
            (item) =>
              item.id === current.channel?.id &&
              (current.mode === 'members'
                ? !lost.has(item.id)
                : item.can_manage),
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
        setNotificationRevision((value) => value + 1)
        if (!submitting.current) void refresh()
      },
      onEvent: (event) => {
        if (
          ['notification.changed', 'channel.list_changed'].includes(
            event.type,
          ) &&
          event.payload.workspace_id === workspaceId
        )
          setNotificationRevision((value) => value + 1)
        if (
          event.type === 'conversation.activity' &&
          event.payload.workspace_id === workspaceId &&
          event.payload.from_me !== true
        )
          setDirectUnread(true)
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

  async function join(channel: Channel) {
    const lifecycleSignal = lifecycle.current?.signal
    if (
      !actionContext.current ||
      submitting.current ||
      !lifecycleSignal ||
      lifecycleSignal.aborted
    )
      return
    const signal = AbortSignal.any([
      lifecycleSignal,
      actionContext.current.signal,
    ])
    submitting.current = true
    request.current?.abort()
    setPending(true)
    setJoinError(null)
    try {
      await joinChannel(workspaceId, channel.id, signal)
      await refresh('', '', signal)
    } catch (reason) {
      if (signal.aborted) return
      // 409 means another tab already joined; 404 means the channel went away.
      if (
        reason instanceof ChannelRequestError &&
        [404, 409].includes(reason.status)
      ) {
        await refresh(
          '',
          reason.status === 404
            ? 'This channel or your permissions changed. Review the updated channel list.'
            : '',
          signal,
        )
        return
      }
      if (accessError(reason)) return
      setJoinError({
        channelId: channel.id,
        message: 'We could not join this channel. Please try again.',
      })
    } finally {
      if (!signal.aborted) {
        submitting.current = false
        setPending(false)
      }
    }
  }

  function open(
    mode: DialogState['mode'],
    trigger: HTMLElement,
    channel?: Channel,
  ) {
    setDialogError('')
    setDialog({ mode, trigger, channel })
  }

  async function save(
    name: string,
    visibility: Channel['visibility'],
    organization?: { category: string | null; sort: number },
    type: Channel['type'] = 'text',
  ) {
    const lifecycleSignal = lifecycle.current?.signal
    if (
      !dialog ||
      dialog.mode === 'members' ||
      !actionContext.current ||
      submitting.current ||
      !lifecycleSignal ||
      lifecycleSignal.aborted
    )
      return
    const controller = new AbortController()
    const signal = AbortSignal.any([
      lifecycleSignal,
      actionContext.current.signal,
      controller.signal,
    ])
    if (dialog.mode === 'organize')
      organizationRequest.current = {
        controller,
        channelId: dialog.channel!.id,
      }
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
        mode === 'organize' && target && organization
          ? await organizeChannel(
              workspaceId,
              target.id,
              organization.category,
              organization.sort,
              signal,
            )
          : mode === 'create'
            ? await createChannel(workspaceId, name, visibility, type, signal)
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
      await refresh(
        mode === 'create'
          ? 'Channel created.'
          : mode === 'rename'
            ? 'Channel renamed.'
            : mode === 'organize'
              ? 'Channel organized.'
              : mode === 'topic'
                ? 'Channel topic updated.'
                : 'Channel archived.',
        '',
        signal,
      )
      if (signal.aborted) return
      if (mode === 'create') navigate(channelsPath(workspaceId, result.id))
      if (mode === 'archive' && target?.id === channelId)
        navigate(channelsPath(workspaceId), { replace: true })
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
        (mode === 'create' || mode === 'rename')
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
          mode === 'organize'
            ? 'Use a category of up to 100 characters and a whole sort order from 0 to 2147483647.'
            : mode === 'topic'
              ? 'Use up to 250 characters without line breaks or control characters.'
              : 'Use 1–100 characters without tabs, newlines or control characters.',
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
      if (organizationRequest.current?.controller === controller)
        organizationRequest.current = null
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
          <div className="flex flex-wrap gap-5 text-sm font-semibold text-accent-text">
            {workspace && Notifications && (
              <Notifications
                workspaceId={workspaceId}
                onUnauthorized={unauthorized}
                revision={notificationRevision}
              />
            )}
            {workspace && (
              <Link
                to={`/app/workspaces/${encodeURIComponent(workspaceId)}/members`}
                className="min-h-11 content-center"
              >
                View members
              </Link>
            )}
            {workspace && (
              <Link
                to={`/app/workspaces/${encodeURIComponent(workspaceId)}/messages`}
                aria-label={
                  directUnread ? 'Direct messages, new messages' : undefined
                }
                className="flex min-h-11 items-center gap-2"
              >
                Direct messages
                {directUnread && (
                  <span
                    aria-hidden="true"
                    className="rounded-full bg-cobalt px-2 py-0.5 text-xs text-white"
                  >
                    New
                  </span>
                )}
              </Link>
            )}
            <Link to="/profile" className="min-h-11 content-center">
              My profile
            </Link>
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
          {state === 'loading' ? 'Loading channels…' : notice}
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
          <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-[17rem_minmax(0,1fr)]">
            <aside className="min-w-0 border-b border-line p-4 sm:p-6 md:border-r md:border-b-0">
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
              <ChannelSidebar
                workspaceId={workspaceId}
                channelId={channelId}
                channels={channels.filter((channel) => channel.is_member)}
                collapsed={collapsed}
                onToggle={onToggleCategory}
              />
              <button
                type="button"
                onClick={() => setBrowsing((value) => !value)}
                aria-expanded={browsing}
                aria-controls="public-channel-browser"
                className="mt-4 min-h-11 text-sm font-semibold text-accent-text"
              >
                Browse public channels
              </button>
            </aside>
            <section
              aria-label="Selected channel"
              className="min-w-0 p-6 sm:p-8 md:min-h-80"
            >
              {browsing && (
                <section
                  id="public-channel-browser"
                  aria-label="Browse public channels"
                  className="mb-6 rounded-xl border border-line p-4"
                >
                  <h2 className="font-display text-xl font-bold">
                    Browse public channels
                  </h2>
                  <ul className="mt-3 space-y-2">
                    {channels
                      .filter(
                        (channel) =>
                          channel.visibility === 'public' && !channel.is_member,
                      )
                      .map((channel) => (
                        <li key={channel.id}>
                          <Link
                            to={channelsPath(workspaceId, channel.id)}
                            onClick={() => {
                              setRevoked((previous) => {
                                const next = new Set(previous)
                                next.delete(channel.id)
                                return next
                              })
                              setBrowsing(false)
                            }}
                            className="block min-h-11 content-center text-sm font-semibold wrap-anywhere text-accent-text"
                          >
                            {channel.name}
                          </Link>
                        </li>
                      ))}
                  </ul>
                  {!channels.some(
                    (channel) =>
                      channel.visibility === 'public' && !channel.is_member,
                  ) && (
                    <p className="mt-3 text-sm text-muted">
                      No other public channels to join.
                    </p>
                  )}
                </section>
              )}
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
                  {!selected.is_member ? (
                    <ChannelJoinPrompt
                      channel={selected}
                      pending={pending}
                      error={
                        joinError?.channelId === selected.id
                          ? joinError.message
                          : ''
                      }
                      onJoin={() => void join(selected)}
                    />
                  ) : (
                    <>
                      {Tasks && (
                        <Tasks
                          key={`tasks:${selected.id}`}
                          workspaceId={workspaceId}
                          channelId={selected.id}
                        />
                      )}
                      {Conversation && (
                        <Conversation
                          key={selected.id}
                          workspaceId={workspaceId}
                          channelId={selected.id}
                          canPost={selected.can_post}
                          checkingPermissions={permissionPending}
                          announcement={selected.type === 'announcement'}
                          permissionRevision={permissionRevision}
                          onPostingDenied={() => void refresh()}
                        />
                      )}
                    </>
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
      {dialog?.mode === 'organize' &&
        dialog.channel &&
        dialog.channel.id === channelId && (
          <ChannelOrganizationDialog
            key={dialog.channel.id}
            channel={dialog.channel}
            pending={pending}
            error={dialogError}
            returnFocus={dialog.trigger}
            onCancel={() => setDialog(null)}
            onSubmit={(category, sort) =>
              void save('', 'public', { category, sort })
            }
          />
        )}
      {dialog?.mode === 'members' &&
        selected &&
        selected.id === dialog.channel?.id && (
          <ChannelMembersDialog
            workspaceId={workspaceId}
            channel={selected}
            returnFocus={dialog.trigger}
            onClose={() => setDialog(null)}
            onAccessError={membersAccessError}
            loadCandidates={loadMemberCandidates}
            onChanged={() => refresh()}
            onLeft={() => {
              focusAfterLeave.current = true
              setDialog(null)
              navigate(channelsPath(workspaceId), { replace: true })
              void refresh('You left the channel.')
            }}
          />
        )}
      {dialog &&
        dialog.mode !== 'organize' &&
        dialog.mode !== 'members' &&
        (!dialog.channel || dialog.channel.id === channelId) && (
          <ChannelDialog
            mode={dialog.mode}
            channel={dialog.channel}
            canCreatePrivate={workspace?.canCreatePrivate ?? false}
            canCreateAnnouncement={workspace?.canCreateAnnouncement ?? false}
            pending={pending}
            error={dialogError}
            returnFocus={dialog.trigger}
            onCancel={() => setDialog(null)}
            onSubmit={(name, visibility, type) =>
              void save(name, visibility, undefined, type)
            }
          />
        )}
    </div>
  )
}
