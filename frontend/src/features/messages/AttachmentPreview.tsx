import { useEffect, useRef, useState } from 'react'
import { queuedPreview } from './attachmentPreviews'

export type AttachmentPreviewProps = { path: string; filename: string }

export function AttachmentPreview({ path, filename }: AttachmentPreviewProps) {
  const target = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === 'undefined',
  )
  const [attempt, setAttempt] = useState(0)
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (visible || !target.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(target.current)
    return () => observer.disconnect()
  }, [visible])
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    let objectUrl = ''
    void queuedPreview(path, controller.signal)
      .then((value) => {
        objectUrl = value
        if (controller.signal.aborted) URL.revokeObjectURL(value)
        else {
          setUrl(value)
          setFailed(false)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, attempt, visible])
  return (
    <div ref={target} className="mb-2 min-h-12">
      {failed ? (
        <div>
          <p className="text-xs text-muted">Preview unavailable.</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false)
              setUrl('')
              setAttempt((value) => value + 1)
            }}
            aria-label={`Retry preview of ${filename}`}
            className="min-h-11 text-sm font-semibold text-accent-text"
          >
            Retry preview
          </button>
        </div>
      ) : url ? (
        <img
          src={url}
          alt={`Preview of ${filename}`}
          onError={() => setFailed(true)}
          className="max-h-64 max-w-full rounded-lg object-contain"
        />
      ) : (
        <p role="status" className="text-xs text-muted">
          Loading preview…
        </p>
      )}
    </div>
  )
}
