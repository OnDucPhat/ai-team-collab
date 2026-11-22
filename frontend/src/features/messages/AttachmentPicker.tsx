import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { acceptedFiles, maxAttachments } from './attachmentsApi'
import type { AttachmentsDraft } from './useAttachments'

export type AttachmentPickerProps = {
  attachments: AttachmentsDraft
  disabled: boolean
  label: string
}
export function AttachmentPicker({
  attachments,
  disabled,
  label,
}: AttachmentPickerProps) {
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  return (
    <div className="mt-3 min-w-0">
      <label className="block text-sm font-semibold">
        {label}
        <input
          ref={input}
          type="file"
          multiple
          accept={acceptedFiles}
          aria-label={label}
          disabled={disabled || attachments.items.length >= maxAttachments}
          onChange={(event) => {
            attachments.select(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }}
          className="mt-2 block w-full min-w-0 rounded-lg border border-line p-2 text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-cobalt file:px-3 file:py-2 file:font-semibold file:text-white disabled:opacity-60"
        />
      </label>
      <p className="mt-2 text-xs text-muted">
        Up to 5 files · 10 MB each · Images, PDF, Word, Excel or ZIP
      </p>
      {attachments.error && (
        <p role="alert" className="mt-2 text-sm text-accent-text">
          {attachments.error}
        </p>
      )}
      {attachments.items.length > 0 && (
        <ul
          ref={list}
          className="mt-3 space-y-2"
          aria-label={`${label} selected`}
        >
          {attachments.items.map((item) => (
            <li
              key={item.key}
              data-key={item.key}
              tabIndex={-1}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-line p-3"
            >
              <span className="min-w-0 flex-1 text-sm wrap-anywhere">
                {item.file.name}
              </span>
              <span role="status" className="text-xs text-muted">
                {(item.file.size / 1_000_000).toFixed(2)} MB · {item.status}
              </span>
              {item.status === 'failed' && item.retryable && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    flushSync(() => attachments.retry(item.key))
                    list.current
                      ?.querySelector<HTMLElement>(`[data-key="${item.key}"]`)
                      ?.focus()
                  }}
                  aria-label={`Retry ${item.file.name}`}
                  className="min-h-11 px-2 text-sm font-semibold text-accent-text"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                disabled={disabled || item.status === 'uploading'}
                onClick={() => {
                  flushSync(() => void attachments.remove(item.key))
                  input.current?.focus()
                }}
                aria-label={`Remove ${item.file.name}`}
                className="min-h-11 px-2 text-sm font-semibold text-accent-text"
              >
                Remove
              </button>
              {item.error && (
                <p role="alert" className="w-full text-sm text-accent-text">
                  {item.error}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
