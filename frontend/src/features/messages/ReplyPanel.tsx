import { AttachmentPicker } from './AttachmentPicker'
import { unavailableFile } from './attachmentsApi'
import { useAttachments } from './useAttachments'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MessageComposer } from './MessageComposer'
import { MessageItem } from './MessageItem'
import { changeFailure } from './messageChanges'
import {
  deleteMessage,
  editMessage,
  findMessages,
  listMessages,
  MessageRequestError,
  sendMessage,
  type Message,
  type MessageMention,
} from './messagesApi'
import {
  applyVersion,
  noVersions,
  type MessageVersions,
} from './messageVersions'

export type ReplyPanelProps = {
  workspaceId: string
  channelId: string
  parent: Message
  revision: number
  targetId?: string
  onClose: () => void
  onRevoke: () => void
  onParent: (parent: Message) => void
  onTargetUnavailable?: () => void
  onMessageUpdated?: (message: Message) => void
  onMessageDeleted?: (id: string) => void
  versions?: MessageVersions
  canPost: boolean
  postingReason: string
  onPostingDenied: () => void
  onSuggestTask?: (messageId: string, trigger: HTMLButtonElement) => void
  currentUserId?: string | null
}

export function ReplyPanel({
  workspaceId,
  channelId,
  parent,
  revision,
  targetId,
  onClose,
  onRevoke,
  onParent,
  onTargetUnavailable,
  onMessageUpdated,
  onMessageDeleted,
  versions = noVersions,
  canPost,
  postingReason,
  onPostingDenied,
  onSuggestTask,
  currentUserId,
}: ReplyPanelProps) {
  const [items, setItems] = useState<Message[]>([])
  const [before, setBefore] = useState<string | null>(null)
  const attachments = useAttachments(workspaceId, channelId)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const replyLog = useRef<HTMLDivElement>(null)
  const focused = useRef(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const request = useRef<AbortController | null>(null)
  const retry = useRef<{
    content: string
    id: string
    files: string
    mentions: MessageMention[]
  } | null>(null)
  const pending = useRef(false)
  const load = useRef<(older?: string) => Promise<void>>(async () => {})
  const revoke = useRef(onRevoke)
  const parentUpdate = useRef(onParent)
  const targetGone = useRef(onTargetUnavailable)
  useEffect(() => {
    revoke.current = onRevoke
    parentUpdate.current = onParent
    targetGone.current = onTargetUnavailable
  }, [onRevoke, onParent, onTargetUnavailable])
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('dialog[open]')
      )
        return
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])
  useEffect(() => {
    const controller = new AbortController()
    focused.current = false
    lifecycle.current = controller
    if (!targetId) textarea.current?.focus()
    load.current = async (older) => {
      request.current?.abort()
      const current = new AbortController()
      request.current = current
      setLoading(true)
      try {
        const page =
          targetId && !older
            ? await findMessages(workspaceId, channelId, current.signal, {
                target: targetId,
                parent: parent.id,
              })
            : await listMessages(
                workspaceId,
                channelId,
                current.signal,
                older,
                parent.id,
              )
        if (current.signal.aborted || controller.signal.aborted) return
        setItems((previous) =>
          [
            ...new Map(
              [...(older ? previous : []), ...page.items].map((item) => [
                item.id,
                item,
              ]),
            ).values(),
          ].sort(
            (a, b) =>
              a.created_at.localeCompare(b.created_at) ||
              a.id.localeCompare(b.id),
          ),
        )
        if (page.parent) parentUpdate.current(page.parent)
        setBefore(page.next_before)
        setError('')
      } catch (reason) {
        if (current.signal.aborted || controller.signal.aborted) return
        if (
          targetId &&
          !older &&
          reason instanceof MessageRequestError &&
          reason.status === 404
        ) {
          targetGone.current?.()
          return
        }
        if (
          reason instanceof MessageRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          revoke.current()
        else setError('We could not load replies. Refresh replies to retry.')
      } finally {
        if (!current.signal.aborted && !controller.signal.aborted)
          setLoading(false)
      }
    }
    const focus = () => {
      void load.current()
    }
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      request.current?.abort()
      retry.current = null
      window.removeEventListener('focus', focus)
    }
  }, [workspaceId, channelId, parent.id, targetId])
  useEffect(() => {
    void load.current()
  }, [revision, targetId])
  useLayoutEffect(() => {
    if (!targetId || focused.current) return
    const element = Array.from(replyLog.current?.children ?? []).find(
      (child) => child.getAttribute('data-message-id') === targetId,
    ) as HTMLElement | undefined
    if (element) {
      focused.current = true
      element.focus({ preventScroll: true })
      if (replyLog.current)
        replyLog.current.scrollTop =
          element.offsetTop - replyLog.current.offsetTop
      element.scrollIntoView?.({ block: 'nearest' })
    }
  }, [items, targetId])
  async function send(mentions: MessageMention[] = []) {
    const signal = lifecycle.current?.signal
    if (
      !signal ||
      signal.aborted ||
      pending.current ||
      !canPost ||
      attachments.busy ||
      (!draft.trim() && !attachments.ids.length) ||
      [...draft].length > 5000
    )
      return
    const attempt =
      retry.current?.content === draft &&
      retry.current.files === JSON.stringify(attachments.ids) &&
      JSON.stringify(retry.current.mentions) === JSON.stringify(mentions)
        ? retry.current
        : {
            content: draft,
            id: crypto.randomUUID(),
            files: JSON.stringify(attachments.ids),
            mentions,
          }
    retry.current = attempt
    pending.current = true
    setSending(true)
    setSent(false)
    setError('')
    try {
      await sendMessage(
        workspaceId,
        channelId,
        attempt.content,
        attempt.id,
        signal,
        parent.id,
        attachments.ids,
        attempt.mentions,
      )
      if (signal.aborted) return
      setDraft('')
      attachments.clear()
      setSent(true)
      retry.current = null
      void load.current()

      textarea.current?.focus()
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof MessageRequestError && reason.status === 403) {
        onPostingDenied()
      } else if (
        reason instanceof MessageRequestError &&
        reason.status === 409 &&
        attempt.files !== '[]'
      ) {
        setError(unavailableFile)
      } else if (
        reason instanceof MessageRequestError &&
        reason.status === 422
      ) {
        setError(
          'Check your text and select mentions again with @. A mentioned member may have changed.',
        )
      } else if (
        reason instanceof MessageRequestError &&
        [401, 404].includes(reason.status)
      )
        revoke.current()
      else
        setError(
          'We could not confirm reply delivery. Your text is saved; send again to retry safely.',
        )
    } finally {
      pending.current = false
      if (!signal.aborted) setSending(false)
    }
  }
  async function change(reply: Message, content?: string) {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted)
      throw new Error(changeFailure(null, content ? 'edit' : 'delete'))
    let failure: unknown
    try {
      if (content === undefined) {
        await deleteMessage(workspaceId, channelId, reply.id, signal)
        onMessageDeleted?.(reply.id)
        setItems((current) => current.filter((item) => item.id !== reply.id))
        // Reload so the parent's reply count comes from the server.
        void load.current()
      } else {
        const update = await editMessage(
          workspaceId,
          channelId,
          reply,
          content,
          signal,
        )
        onMessageUpdated?.(update)
        setItems((current) =>
          current.map((item) => (item.id === update.id ? update : item)),
        )
      }
      return
    } catch (reason) {
      failure = reason
    }
    if (failure instanceof MessageRequestError && failure.status === 401)
      revoke.current()
    throw new Error(
      changeFailure(failure, content === undefined ? 'delete' : 'edit'),
    )
  }
  const own = (reply: Message) =>
    Boolean(currentUserId) &&
    reply.author_id === currentUserId &&
    !reply.deleted_at
  const parentDeleted = Boolean(parent.deleted_at)
  const replies = items
    .map((item) => applyVersion(item, versions.get(item.id)))
    .filter((item) => !item.deleted_at)
  return (
    <section
      role="dialog"
      aria-label="Thread replies"
      className="my-5 rounded-xl border border-line bg-paper p-4 sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-semibold">Thread replies</h4>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 text-sm font-semibold text-accent-text"
        >
          Close replies
        </button>
      </div>
      <MessageItem message={parent} onSuggestTask={onSuggestTask} />
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void load.current()}
          className="min-h-11 text-sm font-semibold text-accent-text"
        >
          Refresh replies
        </button>
        {before && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void load.current(before)}
            className="min-h-11 text-sm font-semibold text-accent-text"
          >
            Load older replies
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="my-3 text-sm">
          {error}
        </p>
      )}
      {loading && (
        <p role="status" className="py-3 text-sm text-muted">
          Loading replies…
        </p>
      )}
      <div
        ref={replyLog}
        role="log"
        aria-label="Replies"
        className="max-h-80 space-y-3 overflow-y-auto py-4"
      >
        {replies.map((item) => (
          <MessageItem
            onSuggestTask={onSuggestTask}
            key={item.id}
            message={item}
            selected={targetId === item.id}
            onEdit={
              own(item) && canPost
                ? (content) => change(item, content)
                : undefined
            }
            onDelete={own(item) ? () => change(item) : undefined}
          />
        ))}
      </div>
      {!loading && replies.length === 0 && (
        <p className="py-3 text-sm text-muted">No replies yet.</p>
      )}
      {sent && (
        <p role="status" className="py-3 text-sm text-muted">
          Reply sent.
        </p>
      )}
      <AttachmentPicker
        attachments={attachments}
        disabled={sending || !canPost || parentDeleted}
        label="Reply files"
      />
      <MessageComposer
        attachments={attachments}
        workspaceId={workspaceId}
        channelId={channelId}
        canPost={canPost && !parentDeleted}
        postingReason={
          parentDeleted
            ? 'This message was deleted, so it cannot get new replies.'
            : postingReason
        }
        kind="Reply"
        draft={draft}
        sending={sending}
        inputRef={textarea}
        onDraft={setDraft}
        onSend={(mentions) => void send(mentions)}
      />
    </section>
  )
}
