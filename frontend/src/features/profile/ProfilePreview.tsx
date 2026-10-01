import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { ProfileAvatar } from './components/ProfileAvatar'
import { previewProfile, type PreviewScenario } from './profilePreviewData'
import { AvatarEditor } from './components/AvatarEditor'

type ProfilePreviewProps = { scenario?: PreviewScenario }

export function ProfilePreview({ scenario = 'normal' }: ProfilePreviewProps) {
  const [savedName, setSavedName] = useState(previewProfile.displayName)
  const [name, setName] = useState(savedName)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [savedPhoto, setSavedPhoto] = useState<string>()
  const [photo, setPhoto] = useState<string>()
  const [photoError, setPhotoError] = useState('')
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [reading, setReading] = useState(false)
  const [photoReady, setPhotoReady] = useState(true)
  const reader = useRef<FileReader | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const expired = scenario === 'session-expired'
  const disabled = saving || expired
  const dirty = name.trim() !== savedName || photo !== savedPhoto

  useEffect(
    () => () => {
      reader.current?.abort()
      window.clearTimeout(timer.current)
    },
    [],
  )

  function choosePhoto(file: File) {
    setPhotoError('')
    setNotice('')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('Choose a JPG, PNG or WebP image.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setPhotoError('This photo is too large. Choose an image up to 2 MB.')
      return
    }
    setReading(true)
    const nextReader = new FileReader()
    reader.current = nextReader
    nextReader.onload = () => {
      if (typeof nextReader.result === 'string') {
        setPhotoReady(false)
        setPhoto(nextReader.result)
      }
      setReading(false)
    }
    nextReader.onerror = () => {
      setPhotoError(
        'We could not read this photo. Please choose another image.',
      )
      setReading(false)
    }
    nextReader.readAsDataURL(file)
  }

  function rejectPhoto() {
    setPhotoReady(true)
    setPhoto(savedPhoto)
    setPhotoError(
      'Your browser cannot display this photo. Please choose another image.',
    )
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dirty || disabled || reading || !photoReady) return
    const trimmedName = name.trim()
    if (!trimmedName || Array.from(trimmedName).length > 100) {
      setNameError('Enter a display name between 1 and 100 characters.')
      return
    }
    setNameError('')
    setSaveError('')
    setSaving(true)
    setNotice('')
    await new Promise((resolve) => {
      timer.current = window.setTimeout(resolve, 450)
    })
    if (scenario === 'save-error') {
      setSaving(false)
      setSaveError(
        'We could not save your profile. Your changes are still here. Please try again.',
      )
      return
    }
    setSavedName(trimmedName)
    setName(trimmedName)
    setSavedPhoto(photo)
    setSaving(false)
    setNotice('Your profile has been saved in this preview.')
  }

  function cancel() {
    setName(savedName)
    setPhoto(savedPhoto)
    setPhotoReady(true)
    setPhotoError('')
    setNameError('')
    setSaveError('')
    setNotice('')
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <a
        href="#profile-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-paper focus:p-4"
      >
        Skip to profile
      </a>
      <header className="border-b border-line">
        <div className="mx-auto flex min-h-20 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <a
            href="/"
            aria-label="6Agents home"
            className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight"
          >
            <BrandMark />
            6Agents
          </a>
          <span className="flex max-w-[min(50%,20rem)] min-w-0 items-center gap-3 text-sm font-medium">
            <span className="hidden truncate text-muted sm:block">
              {savedName}
            </span>
            <ProfileAvatar name={savedName} src={savedPhoto} />
          </span>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-8 sm:px-8 sm:py-12 md:grid-cols-[220px_minmax(0,1fr)] md:gap-16">
        <aside>
          <a
            href="/"
            className="inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-ink"
          >
            <Icon name="back" />
            Back to home
          </a>
          <p className="mt-8 mb-3 hidden text-xs font-semibold tracking-widest text-muted uppercase md:block">
            Account settings
          </p>
          <nav aria-label="Account settings" className="hidden md:block">
            <a
              href="#profile-content"
              aria-current="page"
              className="flex min-h-12 items-center gap-3 rounded-xl bg-periwinkle px-4 text-sm font-semibold text-accent-text"
            >
              <Icon name="members" />
              My profile
            </a>
          </nav>
          <p className="mt-8 hidden max-w-44 text-sm leading-relaxed text-muted md:block">
            A little more you.
            <br />
            Make it easy for your team to recognize you.
          </p>
        </aside>
        <main id="profile-content" className="min-w-0">
          <p className="mb-3 text-xs font-semibold tracking-widest text-accent-text uppercase">
            Personal account
          </p>
          <h1 className="font-display text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">
            Your profile
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-muted">
            How you show up, wherever your team works.
          </p>
          {expired && (
            <p
              role="alert"
              className="mt-8 rounded-xl border border-line bg-profile-subtle p-4 text-sm leading-relaxed text-profile-danger"
            >
              Your session has expired. Sign in again to edit your profile. In
              this preview, select Ready to continue.
            </p>
          )}
          {scenario === 'loading' ? (
            <div
              role="status"
              className="mt-10 flex min-h-64 items-center gap-3 text-muted"
            >
              <span
                aria-hidden="true"
                className="size-5 rounded-full border-2 border-line border-t-accent-text motion-safe:animate-spin"
              />
              Loading your profile…
            </div>
          ) : (
            <>
              <form
                noValidate
                onSubmit={save}
                className="mt-10 sm:mt-12"
                aria-busy={saving}
              >
                <AvatarEditor
                  name={savedName}
                  photo={photo}
                  changed={photo !== savedPhoto}
                  disabled={disabled}
                  reading={reading}
                  error={photoError}
                  onChoose={choosePhoto}
                  onRemove={() => {
                    setPhoto(undefined)
                    setPhotoReady(true)
                    setPhotoError('')
                    setNotice('')
                  }}
                  onImageError={rejectPhoto}
                  onImageLoad={() => setPhotoReady(true)}
                />
                <section aria-labelledby="details-heading" className="py-8">
                  <h2 id="details-heading" className="text-base font-semibold">
                    Personal details
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    This is how your name appears to your teammates.
                  </p>
                  <div className="mt-6 space-y-6">
                    <div>
                      <label
                        htmlFor="display-name"
                        className="mb-2 block text-sm font-medium"
                      >
                        Display name
                      </label>
                      <input
                        id="display-name"
                        name="displayName"
                        autoComplete="nickname"
                        value={name}
                        onChange={(event) => {
                          setName(event.target.value)
                          setNotice('')
                          setNameError('')
                          setSaveError('')
                        }}
                        disabled={disabled}
                        aria-invalid={!!nameError}
                        aria-describedby={
                          nameError ? 'name-help name-error' : 'name-help'
                        }
                        className="min-h-12 w-full rounded-xl border border-profile-border bg-profile-surface px-4 text-base outline-accent-text focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60"
                      />
                      <p id="name-help" className="mt-2 text-xs text-muted">
                        Use the name your team knows you by. 1 to 100
                        characters.
                      </p>
                      {nameError && (
                        <p
                          id="name-error"
                          role="alert"
                          className="mt-2 text-sm text-profile-danger"
                        >
                          {nameError}
                        </p>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="profile-email"
                        className="mb-2 block text-sm font-medium"
                      >
                        Email address
                      </label>
                      <input
                        id="profile-email"
                        type="email"
                        value={previewProfile.email}
                        readOnly
                        aria-describedby="email-help"
                        className="min-h-12 w-full rounded-xl border border-profile-border bg-profile-subtle px-4 text-base text-profile-muted outline-accent-text focus-visible:outline-3 focus-visible:outline-offset-2"
                      />
                      <p
                        id="email-help"
                        className="mt-2 flex items-center gap-1.5 text-xs leading-relaxed text-muted"
                      >
                        <Icon name="lock" />
                        Your email is linked to your account and cannot be
                        edited here.
                      </p>
                    </div>
                  </div>
                </section>
                {saveError && (
                  <p
                    role="alert"
                    className="mb-4 text-sm leading-relaxed text-profile-danger"
                  >
                    {saveError}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
                  <p
                    role="status"
                    className="text-sm leading-relaxed text-muted"
                  >
                    {notice ||
                      (saving
                        ? 'Saving your changes…'
                        : dirty
                          ? 'You have unsaved changes.'
                          : 'All changes saved.')}
                  </p>
                  <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
                    <button
                      type="button"
                      onClick={cancel}
                      disabled={!dirty || disabled || reading}
                      className="min-h-11 rounded-full px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Cancel
                    </button>
                    <Button
                      variant="primary"
                      size="small"
                      type="submit"
                      disabled={!dirty || disabled || reading || !photoReady}
                      className="min-h-11 min-w-36 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                  </div>
                </div>
              </form>
              <section
                aria-label="Saved profile preview"
                className="mt-10 border-t border-line pt-6"
              >
                <p className="text-xs font-semibold tracking-widest text-muted uppercase">
                  Visible to your team
                </p>
                <div className="mt-4 flex min-w-0 items-center gap-3">
                  <ProfileAvatar name={savedName} src={savedPhoto} />
                  <div className="min-w-0">
                    <h2 className="font-semibold break-words">{savedName}</h2>
                    <p className="mt-1 text-sm text-muted">
                      {previewProfile.email}
                    </p>
                  </div>
                </div>
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
