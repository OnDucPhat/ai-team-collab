import { MessageRequestError } from './messagesApi'

let queue: Promise<void> = Promise.resolve()

export function queuedPreview(
  path: string,
  signal: AbortSignal,
): Promise<string> {
  const result = queue.then(async () => {
    signal.throwIfAborted()
    const response = await fetch(path, {
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!response.ok) throw new MessageRequestError(response.status)
    const blob = await response.blob()
    signal.throwIfAborted()
    if (blob.size > 10_000_000 || blob.type !== 'image/webp')
      throw new Error('Invalid preview')
    return URL.createObjectURL(blob)
  })
  queue = result.then(
    () => {},
    () => {},
  )
  return result
}
