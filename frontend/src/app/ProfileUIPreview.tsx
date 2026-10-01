import { useState } from 'react'
import { ProfilePreview } from '@/features/profile/ProfilePreview'
import type { PreviewScenario } from '@/features/profile/profilePreviewData'

export function ProfileUIPreview() {
  const [scenario, setScenario] = useState<PreviewScenario>('normal')
  const [revision, setRevision] = useState(0)
  const [theme, setTheme] = useState('system')

  return (
    <div data-preview-theme={theme}>
      <div
        aria-label="UI preview controls"
        role="region"
        className="border-b border-line bg-profile-subtle text-ink"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-3 sm:px-8">
          <p className="text-xs leading-relaxed">
            <span className="mr-2 font-semibold text-accent-text">
              UI preview
            </span>
            Sample data. Changes reset on refresh.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="preview-state"
              className="text-xs font-medium text-profile-muted"
            >
              Preview state
            </label>
            <select
              id="preview-state"
              value={scenario}
              onChange={(event) =>
                setScenario(event.target.value as PreviewScenario)
              }
              className="min-h-9 rounded-lg border border-profile-border bg-profile-surface px-3 text-xs outline-accent-text focus-visible:outline-3 focus-visible:outline-offset-2"
            >
              <option value="normal">Ready</option>
              <option value="loading">Loading</option>
              <option value="save-error">Save fails</option>
              <option value="session-expired">Session expired</option>
            </select>
            <label
              htmlFor="preview-theme"
              className="text-xs font-medium text-profile-muted"
            >
              Theme
            </label>
            <select
              id="preview-theme"
              value={theme}
              onChange={(event) => setTheme(event.target.value)}
              className="min-h-9 rounded-lg border border-profile-border bg-profile-surface px-3 text-xs outline-accent-text focus-visible:outline-3 focus-visible:outline-offset-2"
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
            <button
              type="button"
              onClick={() => {
                setScenario('normal')
                setRevision((value) => value + 1)
              }}
              className="min-h-9 rounded-lg px-2 text-xs font-semibold underline underline-offset-4"
            >
              Reset preview
            </button>
          </div>
        </div>
      </div>
      <ProfilePreview key={`${scenario}-${revision}`} scenario={scenario} />
    </div>
  )
}
