import { useCallback, useEffect, useRef, useState } from 'react'
import {
  acceptedFiles,
  maxAttachments,
  maxFileSize,
  removeAttachment,
  uploadAttachment,
  type Attachment,
} from './attachmentsApi'
import { retryWhenBusy } from './busyRetry'
import { MessageRequestError } from './messagesApi'

type PendingAttachment = {
  key: string
  file: File
  token: string
  status: 'queued' | 'uploading' | 'ready' | 'failed'
  attachment?: Attachment
  error?: string
  retryable?: boolean
}

function uploadFailure(reason: unknown) {
  const status = reason instanceof MessageRequestError ? reason.status : 0
  if (status === 409 || status === 502)
    return {
      error: 'Upload outcome is pending. Remove this file and choose it again.',
      retryable: false,
    }
  if (status === 413 || status === 422)
    return {
      error:
        'The server cannot accept this file. Remove it and choose a supported file.',
      retryable: false,
    }
  if ([401, 403, 404].includes(status))
    return {
      error: 'File access is unavailable. Refresh your channel permissions.',
      retryable: true,
    }
  if (status === 429)
    return {
      error: 'The file service is busy. Retry in a moment.',
      retryable: true,
    }
  return {
    error: 'Upload was not confirmed. Retry or remove this file.',
    retryable: true,
  }
}

export function useAttachments(workspaceId: string, channelId: string) {
  const [items, setItems] = useState<PendingAttachment[]>([])
  const [error, setError] = useState('')
  const rows = useRef<PendingAttachment[]>([])
  const lifecycle = useRef(new AbortController())
  const working = useRef(false)
  useEffect(() => {
    lifecycle.current = new AbortController()
    // Read the rows at unmount: they are the abandoned drafts that still use quota.
    const drafts = rows
    return () => {
      lifecycle.current.abort()
      for (const row of drafts.current)
        if (row.attachment)
          void removeAttachment(
            workspaceId,
            channelId,
            row.attachment.id,
          ).catch(() => {})
    }
  }, [workspaceId, channelId])
  function update(next: PendingAttachment[]) {
    rows.current = next
    setItems(next)
  }
  function replace(key: string, changes: Partial<PendingAttachment>) {
    update(
      rows.current.map((row) =>
        row.key === key ? { ...row, ...changes } : row,
      ),
    )
  }
  async function pump() {
    if (working.current) return
    working.current = true
    const signal = lifecycle.current.signal
    try {
      while (!signal.aborted) {
        const row = rows.current.find((item) => item.status === 'queued')
        if (!row) break
        replace(row.key, { status: 'uploading' })
        try {
          const attachment = await retryWhenBusy(
            () =>
              uploadAttachment(
                workspaceId,
                channelId,
                row.file,
                row.token,
                signal,
              ),
            signal,
          )
          if (!signal.aborted)
            replace(row.key, {
              status: 'ready',
              attachment,
              error: undefined,
              retryable: undefined,
            })
        } catch (reason) {
          if (signal.aborted) break
          replace(row.key, { status: 'failed', ...uploadFailure(reason) })
        }
      }
    } finally {
      working.current = false
    }
  }
  function select(files: File[]) {
    setError('')
    if (files.length + rows.current.length > maxAttachments) {
      setError(`Choose at most ${maxAttachments} files per message.`)
      return
    }
    if (
      files.some(
        (file) =>
          file.size === 0 ||
          file.size > maxFileSize ||
          !acceptedFiles
            .split(',')
            .some((extension) => file.name.toLowerCase().endsWith(extension)),
      )
    ) {
      setError('Choose supported, nonempty files up to 10 MB each.')
      return
    }
    update([
      ...rows.current,
      ...files.map((file) => ({
        key: crypto.randomUUID(),
        token: crypto.randomUUID(),
        file,
        status: 'queued' as const,
      })),
    ])
    void pump()
  }
  async function remove(key: string) {
    const row = rows.current.find((item) => item.key === key)
    if (!row) return
    update(rows.current.filter((item) => item.key !== key))
    if (row.attachment) {
      try {
        await removeAttachment(
          workspaceId,
          channelId,
          row.attachment.id,
          lifecycle.current.signal,
        )
      } catch {
        if (!lifecycle.current.signal.aborted)
          setError(
            'The file was removed from your draft. Server cleanup will retry later.',
          )
      }
    }
  }
  function retry(key: string) {
    replace(key, { status: 'queued', error: undefined, retryable: undefined })
    void pump()
  }
  const clear = useCallback(() => {
    rows.current = []
    setItems([])
    setError('')
  }, [])
  return {
    items,
    error,
    select,
    remove,
    retry,
    ids: items.flatMap((item) => (item.attachment ? [item.attachment.id] : [])),
    busy: items.some((item) => item.status !== 'ready'),
    clear,
  }
}
export type AttachmentsDraft = ReturnType<typeof useAttachments>
