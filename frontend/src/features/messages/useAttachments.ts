import { useCallback, useEffect, useRef, useState } from 'react'
import {
  acceptedFiles,
  maxAttachments,
  maxFileSize,
  removeAttachment,
  uploadAttachment,
  type Attachment,
} from './attachmentsApi'
import { MessageRequestError } from './messagesApi'

type PendingAttachment = {
  key: string
  file: File
  token: string
  status: 'queued' | 'uploading' | 'ready' | 'failed'
  attachment?: Attachment
  error?: string
}

export function useAttachments(workspaceId: string, channelId: string) {
  const [items, setItems] = useState<PendingAttachment[]>([])
  const [error, setError] = useState('')
  const rows = useRef<PendingAttachment[]>([])
  const lifecycle = useRef(new AbortController())
  const working = useRef(false)
  useEffect(() => {
    lifecycle.current = new AbortController()
    return () => lifecycle.current.abort()
  }, [])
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
          const attachment = await uploadAttachment(
            workspaceId,
            channelId,
            row.file,
            row.token,
            signal,
          )
          if (!signal.aborted)
            replace(row.key, { status: 'ready', attachment, error: undefined })
        } catch (reason) {
          if (signal.aborted) break
          const message =
            reason instanceof MessageRequestError && reason.status === 409
              ? 'Upload outcome is pending. Remove this file and choose it again.'
              : reason instanceof MessageRequestError &&
                  [401, 403, 404].includes(reason.status)
                ? 'File access is unavailable. Refresh your channel permissions.'
                : 'Upload was not confirmed. Retry or remove this file.'
          replace(row.key, { status: 'failed', error: message })
        }
      }
    } finally {
      working.current = false
    }
  }
  function select(files: File[]) {
    setError('')
    if (files.length + rows.current.length > maxAttachments) {
      setError('Choose at most 5 files per message.')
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
    replace(key, { status: 'queued', error: undefined })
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
