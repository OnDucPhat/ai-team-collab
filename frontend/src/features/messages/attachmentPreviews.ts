import { maxFileSize } from './attachmentsApi'
import { retryWhenBusy } from './busyRetry'
import { MessageRequestError } from './messagesApi'

let queue: Promise<void> = Promise.resolve()

export function queuedPreview(
  path: string,
  signal: AbortSignal,
): Promise<string> {
  const result = queue.then(async () => {
    signal.throwIfAborted()
    const response = await retryWhenBusy(async () => {
      const response = await fetch(path, {
        signal,
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) throw new MessageRequestError(response.status)
      return response
    }, signal)
    const blob = await response.blob()
    signal.throwIfAborted()
    if (blob.size > maxFileSize || blob.type !== 'image/webp')
      throw new Error('Invalid preview')
    return URL.createObjectURL(blob)
  })
  queue = result.then(
    () => {},
    () => {},
  )
  return result
}
