import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { Icon } from '@/components/Icon'
import { ProfileAvatar } from './components/ProfileAvatar'
import { AvatarEditor } from './components/AvatarEditor'
import {
  loadProfile,
  updateProfile,
  uploadAvatar,
  removeAvatar,
  ProfileRequestError,
  type UserProfile,
} from './profileApi'

type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized'

export function ProfilePage() {
  const [profile, setProfile] = useState<UserProfile>()
  const [state, setState] = useState<LoadState>('loading')
  const [attempt, setAttempt] = useState(0)
  const [name, setName] = useState('')
  const [photo, setPhoto] = useState<string>()
  const [file, setFile] = useState<File>()
  const [removed, setRemoved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [reading, setReading] = useState(false)
  const [photoReady, setPhotoReady] = useState(true)
  const [previewVersion, setPreviewVersion] = useState(0)
  const reader = useRef<FileReader | null>(null)
  const active = useRef(true)
  const saveRequest = useRef<AbortController | null>(null)
  const submitting = useRef(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const savedName = profile?.display_name ?? ''
  const savedPhoto = profile?.avatar_url ?? undefined
  const disabled = saving
  const dirty = name.trim() !== savedName || !!file || removed

  useEffect(() => {
    const controller = new AbortController()
    loadProfile(controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return
        setProfile(loaded)
        setName(loaded.display_name)
        setPhoto(loaded.avatar_url ?? undefined)
        setState('ready')
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setState(
          reason instanceof ProfileRequestError && reason.status === 401
            ? 'unauthorized'
            : 'error',
        )
      },
    )
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      reader.current?.abort()
      saveRequest.current?.abort()
    }
  }, [])

  function retry() {
    setState('loading')
    setAttempt((value) => value + 1)
  }

  function choosePhoto(nextFile: File) {
    setPhotoError('')
    setSaveError('')
    setNotice('')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(nextFile.type)) {
      setPhotoError('Choose a JPG, PNG or WebP image.')
      return
    }
    if (nextFile.size > 2 * 1024 * 1024) {
      setPhotoError('This photo is too large. Choose an image up to 2 MiB.')
      return
    }
    reader.current?.abort()
    setReading(true)
    const nextReader = new FileReader()
    reader.current = nextReader
    nextReader.onload = () => {
      if (reader.current !== nextReader) return
      if (typeof nextReader.result === 'string') {
        setPreviewVersion((value) => value + 1)
        setPhotoReady(false)
        setPhoto(nextReader.result)
        setFile(nextFile)
        setRemoved(false)
      }
      setReading(false)
    }
    nextReader.onerror = () => {
      if (reader.current !== nextReader) return
      setPhotoError(
        'We could not read this photo. Please choose another image.',
      )
      setReading(false)
    }
    nextReader.readAsDataURL(nextFile)
  }

  function rejectPhoto() {
    if (!file) return
    setPhotoReady(true)
    setPhoto(savedPhoto)
    setFile(undefined)
    setRemoved(false)
    setPhotoError(
      'Your browser cannot display this photo. Please choose another image.',
    )
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || !dirty || submitting.current || reading || !photoReady)
      return
    const trimmedName = name.trim()
    const hasControl = /[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069]/u.test(name)
    if (!trimmedName || Array.from(trimmedName).length > 100 || hasControl) {
      setNameError(
        'Enter a display name between 1 and 100 characters without control characters.',
      )
      nameInput.current?.focus()
      return
    }
    setNameError('')
    setSaveError('')
    setNotice('')
    submitting.current = true
    setSaving(true)
    let nameSaved = false
    const controller = new AbortController()
    saveRequest.current = controller
    try {
      let saved = profile
      if (trimmedName !== savedName) {
        saved = await updateProfile(trimmedName, controller.signal)
        // Navigation can change the session; never start a second write after leaving.
        if (!active.current) return
        setProfile(saved)
        setName(saved.display_name)
        nameSaved = true
      }
      if (file) saved = await uploadAvatar(file, controller.signal)
      else if (removed) saved = await removeAvatar(controller.signal)
      if (!active.current) return
      setProfile(saved)
      setName(saved.display_name)
      setPhoto(saved.avatar_url ?? undefined)
      setFile(undefined)
      setRemoved(false)
      setPhotoReady(true)
      setNotice('Your profile has been saved.')
    } catch (reason) {
      if (!active.current) return
      if (reason instanceof ProfileRequestError && reason.status === 401) {
        setSaveError(
          nameSaved
            ? removed
              ? 'Your name was saved, but your photo removal was not saved. Sign in and remove your photo again.'
              : 'Your name was saved, but your photo was not saved. Sign in and select your photo again.'
            : 'Your changes were not saved. Sign in and enter your changes again.',
        )
        setProfile(undefined)
        setState('unauthorized')
      } else {
        const details =
          reason instanceof ProfileRequestError && reason.status === 413
            ? 'Choose a photo up to 2 MiB.'
            : reason instanceof ProfileRequestError && reason.status === 429
              ? 'Too many photo uploads. Please wait up to 15 minutes before trying again.'
              : reason instanceof ProfileRequestError &&
                  reason.status === 422 &&
                  file
                ? 'Choose a valid, static JPG, PNG or WebP image up to 4096 pixels per side.'
                : 'Your unsaved changes are still here. Please try again.'
        setSaveError(
          `${nameSaved ? 'Your name was saved, but we could not save your photo.' : 'We could not save your profile.'} ${details}`,
        )
      }
    } finally {
      submitting.current = false
      saveRequest.current = null
      if (active.current) setSaving(false)
    }
  }

  function cancel() {
    reader.current?.abort()
    setName(savedName)
    setPhoto(savedPhoto)
    setFile(undefined)
    setRemoved(false)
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
          <Link
            to="/"
            aria-label="6Agents home"
            className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight"
          >
            <BrandMark />
            6Agents
          </Link>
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
          <Link
            to="/app/workspaces"
            className="inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-ink"
          >
            <Icon name="back" />
            Back to workspaces
          </Link>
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
        </aside>
        <main id="profile-content" className="min-w-0">
          <p className="mb-3 text-xs font-semibold tracking-widest text-accent-text uppercase">
            Personal account
          </p>
          <h1 className="font-display text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">
            Your profile
          </h1>
          {state === 'unauthorized' && (
            <p
              role="alert"
              className="mt-8 rounded-xl border border-line bg-profile-subtle p-4 text-sm leading-relaxed text-profile-danger"
            >
              Your session has expired. Sign in again to edit your profile.{' '}
              {saveError && <>{saveError} </>}
              <Link
                to="/login"
                className="font-semibold underline underline-offset-4"
              >
                Sign in
              </Link>
            </p>
          )}
          {state === 'loading' ? (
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
          ) : state === 'error' ? (
            <section className="mt-10">
              <p role="alert" className="text-profile-danger">
                We could not load your profile. Please try again.
              </p>
              <Button
                type="button"
                variant="primary"
                className="mt-6"
                onClick={retry}
              >
                Try again
              </Button>
            </section>
          ) : state === 'ready' ? (
            <>
              <form
                noValidate
                aria-label="Edit profile"
                onSubmit={save}
                className="mt-10 sm:mt-12"
                aria-busy={saving}
              >
                <AvatarEditor
                  name={savedName}
                  photo={photo}
                  previewVersion={previewVersion}
                  changed={!!file || removed}
                  disabled={disabled}
                  reading={reading}
                  error={photoError}
                  onChoose={choosePhoto}
                  onRemove={() => {
                    setPhoto(undefined)
                    setFile(undefined)
                    setRemoved(!!savedPhoto)
                    setSaveError('')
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
                  <div className="mt-6 space-y-6">
                    <div>
                      <label
                        htmlFor="display-name"
                        className="mb-2 block text-sm font-medium"
                      >
                        Display name
                      </label>
                      <input
                        ref={nameInput}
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
                        aria-describedby={nameError ? 'name-error' : undefined}
                        className="min-h-12 w-full rounded-xl border border-profile-border bg-profile-surface px-4 text-base outline-accent-text focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60"
                      />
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
                        value={profile?.email ?? ''}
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
            </>
          ) : null}
        </main>
      </div>
    </div>
  )
}
