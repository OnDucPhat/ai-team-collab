import { useRef } from 'react'
import { ProfileAvatar } from './ProfileAvatar'

type AvatarEditorProps = {
  name: string
  photo?: string
  previewVersion?: number
  changed: boolean
  disabled: boolean
  reading: boolean
  error: string
  onChoose: (file: File) => void
  onRemove: () => void
  onImageError: () => void
  onImageLoad: () => void
}

export function AvatarEditor({
  name,
  photo,
  previewVersion,
  changed,
  disabled,
  reading,
  error,
  onChoose,
  onRemove,
  onImageError,
  onImageLoad,
}: AvatarEditorProps) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <section
      aria-labelledby="photo-heading"
      className="border-b border-line pb-8"
    >
      <h2 id="photo-heading" className="text-base font-semibold">
        Profile photo
      </h2>
      <div className="mt-5 flex flex-wrap items-center gap-6">
        <ProfileAvatar
          key={previewVersion}
          name={name}
          src={photo}
          large
          preview={changed && !!photo}
          onImageError={onImageError}
          onImageLoad={onImageLoad}
        />
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled || reading}
              onClick={() => input.current?.click()}
              className="min-h-11 rounded-full border border-profile-border bg-profile-surface px-5 text-sm font-semibold hover:border-accent-text disabled:cursor-not-allowed disabled:opacity-50"
            >
              {reading ? 'Reading photo…' : 'Change photo'}
            </button>
            {photo && (
              <button
                type="button"
                disabled={disabled || reading}
                onClick={onRemove}
                className="min-h-11 rounded-full px-4 text-sm font-medium text-muted hover:text-ink disabled:opacity-50"
              >
                Remove photo
              </button>
            )}
          </div>
          <input
            ref={input}
            type="file"
            aria-label="Choose profile photo"
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled || reading}
            tabIndex={-1}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) onChoose(file)
            }}
          />
          <p className="mt-3 text-xs leading-relaxed text-muted">
            JPG, PNG or WebP. Up to 2 MiB.
          </p>
          {changed && (
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Your photo will update when you save.
            </p>
          )}
        </div>
      </div>
      {error && (
        <p
          role="alert"
          className="mt-4 text-sm leading-relaxed text-profile-danger"
        >
          {error}
        </p>
      )}
    </section>
  )
}
