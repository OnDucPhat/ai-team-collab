import { AttachmentPreview } from './AttachmentPreview'
import { useContext } from 'react'
import { AttachmentsContext } from './attachmentsContext'
import { attachmentPath, type Attachment } from './attachmentsApi'

export type MessageAttachmentsProps = { attachments: Attachment[] }
export function MessageAttachments({ attachments }: MessageAttachmentsProps) {
  const context = useContext(AttachmentsContext)
  if (!context || !attachments.length) return null
  return (
    <ul aria-label="Attached files" className="mt-3 space-y-2">
      {attachments.map((file) => {
        const path = attachmentPath(
          context.workspaceId,
          context.channelId,
          file.id,
        )
        return (
          <li
            key={file.id}
            className="min-w-0 rounded-lg border border-line p-3"
          >
            {file.has_preview && (
              <AttachmentPreview
                path={`${path}/preview`}
                filename={file.filename}
              />
            )}
            <a
              href={`${path}/download`}
              download
              className="block min-h-11 py-2 text-sm font-semibold wrap-anywhere text-accent-text"
            >
              Download {file.filename}
            </a>
            <p className="text-xs text-muted">
              {(file.size / 1_000_000).toFixed(2)} MB
            </p>
          </li>
        )
      })}
    </ul>
  )
}
