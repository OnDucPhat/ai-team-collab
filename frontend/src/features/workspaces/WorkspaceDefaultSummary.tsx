import { Icon } from '@/components/Icon'
import { workspacePath } from './workspacePreferences'
import type { Workspace } from './workspacesApi'

export type WorkspaceDefaultSummaryProps = {
  workspace?: Workspace
  state: 'loading' | 'ready' | 'error'
  pending: boolean
  onClear: () => void
}

export function WorkspaceDefaultSummary({
  workspace,
  state,
  pending,
  onClear,
}: WorkspaceDefaultSummaryProps) {
  return (
    <section
      aria-label="Default workspace preference"
      className="mb-6 border-y border-line py-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xs font-semibold tracking-wider text-muted uppercase">
            Start after sign-in
          </h2>
          {state === 'loading' ? (
            <p role="status" className="mt-2 text-sm text-muted">
              Loading your sign-in preference…
            </p>
          ) : state === 'error' ? (
            <p className="mt-2 text-sm text-muted">
              Your saved default is unavailable. Reload it before making another
              change.
            </p>
          ) : workspace ? (
            <>
              <p className="mt-2 flex items-center gap-2 font-semibold wrap-anywhere">
                <span className="shrink-0 text-accent-text">
                  <Icon name="check" />
                </span>
                {workspace.name}
              </p>
              <p className="mt-1 text-sm text-muted">
                You'll open this workspace automatically after you sign in.
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 font-semibold">No default selected</p>
              <p className="mt-1 text-sm text-muted">
                After you sign in, you'll see all your workspaces.
              </p>
            </>
          )}
        </div>
        {state === 'ready' && workspace && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href={workspacePath(workspace.id)}
              className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-accent-text"
            >
              Open default workspace
              <Icon name="forward" />
            </a>
            <button
              type="button"
              onClick={onClear}
              disabled={pending}
              className="min-h-11 text-sm text-muted disabled:opacity-50"
            >
              Clear default workspace
            </button>
          </div>
        )}
      </div>
      {state === 'ready' && (
        <p className="mt-3 text-xs text-muted">
          To {workspace ? 'change' : 'choose'} your default, open a workspace's
          ··· menu and select Set as default.
        </p>
      )}
      {pending && (
        <p role="status" className="mt-3 text-sm text-accent-text">
          Saving your sign-in preference…
        </p>
      )}
    </section>
  )
}
