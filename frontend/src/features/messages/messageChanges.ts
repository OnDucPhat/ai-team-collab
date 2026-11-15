import { MessageRequestError, type Message } from './messagesApi'

export function isShown(message: Message) {
  // A deleted parent stays as a placeholder only while it still has replies.
  return !message.deleted_at || (message.reply_count ?? 0) > 0
}

export function withDeleted(items: Message[], id: string) {
  return items.map((item) =>
    item.id === id
      ? {
          ...item,
          content: '',
          deleted_at: item.deleted_at ?? new Date().toISOString(),
        }
      : item,
  )
}

export function changeFailure(reason: unknown, change: 'edit' | 'delete') {
  if (reason instanceof MessageRequestError && reason.status === 403)
    return change === 'edit'
      ? 'You can no longer edit this message.'
      : 'You can no longer delete this message.'
  if (reason instanceof MessageRequestError && reason.status === 404)
    return 'This message is no longer available. Refresh messages to update.'
  return change === 'edit'
    ? 'We could not save your edit. Try again.'
    : 'We could not delete this message. Try again.'
}
