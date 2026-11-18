import { MessageRequestError } from './messagesApi'

// The backend serves one file transfer at a time for all users and answers
// 429 to the rest, so a short wait usually succeeds.
const delays = [500, 1000, 2000]

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

export async function retryWhenBusy<T>(
  run: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  for (const delay of delays) {
    try {
      return await run()
    } catch (reason) {
      if (!(reason instanceof MessageRequestError) || reason.status !== 429)
        throw reason
    }
    await pause(delay, signal)
  }
  return run()
}
