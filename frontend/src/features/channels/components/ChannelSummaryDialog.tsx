import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import {
  summarizeChannel,
  SummaryRequestError,
  type SummaryRange,
  type SummaryResult,
} from '../channelAiApi'
import { summaryRanges, summarySections } from '../channelSummaryContent'

type ChannelSummaryDialogProps = {
  workspaceId: string
  channelId: string
  returnFocus: HTMLButtonElement
  onClose: () => void
  onRevoke: () => void
}

export function ChannelSummaryDialog({
  workspaceId,
  channelId,
  returnFocus,
  onClose,
  onRevoke,
}: ChannelSummaryDialogProps) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const rangeInput = useRef<HTMLSelectElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [range, setRange] = useState<SummaryRange>('24h')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<SummaryResult | null>(null)
  const summary = result?.summary

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    rangeInput.current?.focus()
    return () => {
      pending.current?.abort()
      element?.close()
      if (returnFocus.isConnected) returnFocus.focus()
    }
  }, [returnFocus])

  async function generate() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setResult(null)
    setError('')
    try {
      const next = await summarizeChannel(
        workspaceId,
        channelId,
        range,
        controller.signal,
      )
      if (!controller.signal.aborted) setResult(next)
    } catch (failure) {
      if (controller.signal.aborted) return
      if (
        failure instanceof SummaryRequestError &&
        [401, 403, 404].includes(failure.status)
      ) {
        onRevoke()
        return
      }
      setError(
        failure instanceof SummaryRequestError
          ? failure.message
          : 'Could not summarize the channel. Try again.',
      )
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <h2 id={`${id}-title`} className="font-display text-2xl font-bold">
        Summarize channel
      </h2>
      <p id={`${id}-description`} className="mt-3 text-sm text-muted">
        Messages in the selected range are sent to DeepSeek to generate a
        summary.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void generate()
        }}
      >
        <label className="mt-5 block text-sm font-semibold">
          Time range
          <select
            ref={rangeInput}
            value={range}
            disabled={loading}
            onChange={(event) => {
              setRange(event.currentTarget.value as SummaryRange)
              setResult(null)
              setError('')
            }}
            className="mt-2 block min-h-11 w-full rounded-lg border border-muted bg-paper px-3 text-ink focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-accent-text"
          >
            {summaryRanges.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-5" aria-live="polite">
          {loading && (
            <p role="status" className="text-sm text-muted">
              Generating a summary…
            </p>
          )}
          {result?.reason === 'no_messages' && (
            <p className="text-sm text-muted">
              There are no messages with text in this range.
            </p>
          )}
          {summary && (
            <div className="space-y-4 text-sm wrap-anywhere">
              {result?.partial && (
                <p className="text-muted">
                  The summary covers part of the selected range. Older content
                  was omitted.
                </p>
              )}
              {summarySections.map(([key, title]) => {
                const items = summary[key]
                return (
                  <section key={key}>
                    <h3 className="font-semibold">{title}</h3>
                    {items.length ? (
                      <ul className="mt-1 list-disc space-y-1 pl-5">
                        {items.map((item, index) => (
                          <li key={`${index}:${item}`}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">None found.</p>
                    )}
                  </section>
                )
              })}
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button type="button" size="small" variant="dark" onClick={onClose}>
            Close
          </Button>
          <Button
            type="submit"
            size="small"
            variant="primary"
            disabled={loading}
          >
            {error ? 'Retry' : 'Generate summary'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
