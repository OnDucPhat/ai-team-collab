type PreviewProfile = {
  displayName: string
  email: string
}

export const previewProfile = {
  displayName: 'Alex Morgan',
  email: 'alex@example.com',
} satisfies PreviewProfile

export type PreviewScenario =
  'normal' | 'loading' | 'save-error' | 'session-expired'
