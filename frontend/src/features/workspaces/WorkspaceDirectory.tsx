import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/cn'
import { Icon } from '@/components/Icon'
import { workspacePath } from './workspacePreferences'
import type { Workspace } from './workspacesApi'

export type WorkspaceDirectoryProps = {
  workspaces: Workspace[]
  defaultId?: string | null
  renderActions: (workspace: Workspace) => ReactNode
}
const roleLabels = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const
const date = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })

export function WorkspaceDirectory({
  workspaces,
  defaultId,
  renderActions,
}: WorkspaceDirectoryProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('name')
  const visible = workspaces
    .filter((workspace) =>
      workspace.name
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        (sort === 'updated'
          ? Date.parse(b.updated_at) - Date.parse(a.updated_at)
          : a.name.localeCompare(b.name)) || a.id.localeCompare(b.id),
    )
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <label className="flex w-full items-center gap-2 rounded-lg border border-line px-3 text-muted sm:w-80">
          <Icon name="search" />
          <span className="sr-only">Search workspaces</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            placeholder="Search workspaces"
            className="min-h-11 w-full min-w-0 bg-paper text-base text-ink placeholder:text-muted sm:text-sm"
          />
        </label>
        <div className="flex w-full items-center justify-between gap-4 sm:w-auto">
          <p aria-live="polite" className="text-xs text-muted">
            {visible.length} {visible.length === 1 ? 'workspace' : 'workspaces'}
          </p>
          <label className="relative text-sm">
            <span className="sr-only">Sort workspaces</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="min-h-11 appearance-none rounded-lg border border-line bg-paper pr-10 pl-3 text-ink"
            >
              <option value="name">Name A–Z</option>
              <option value="updated">Recently updated</option>
            </select>
            <span
              className="pointer-events-none absolute inset-y-0 right-3 flex items-center"
              aria-hidden="true"
            >
              <Icon name="chevron" />
            </span>
          </label>
        </div>
      </div>
      {workspaces.length === 0 ? (
        <div className="border-y border-line py-10">
          <h3 className="text-lg font-semibold">No workspaces yet.</h3>
          <p className="mt-2 text-sm text-muted">
            Create your first workspace to give your team a place to get
            started.
          </p>
        </div>
      ) : visible.length === 0 ? (
        <div className="border-y border-line py-8">
          <p>No matching workspaces.</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-3 min-h-11 cursor-pointer font-semibold text-accent-text"
          >
            Clear search
          </button>
        </div>
      ) : (
        <table
          aria-label="Workspace directory"
          className="block w-full border-collapse text-left text-sm sm:table"
        >
          <thead className="sr-only sm:not-sr-only sm:table-header-group">
            <tr className="border-b border-line text-xs text-muted">
              <th scope="col" className="px-3 py-3 font-medium">
                Workspace
              </th>
              <th scope="col" className="px-3 py-3 font-medium">
                Your role
              </th>
              <th
                scope="col"
                className="hidden px-3 py-3 font-medium md:table-cell"
              >
                Created
              </th>
              <th scope="col" className="px-3 py-3 font-medium">
                Updated
              </th>
              <th scope="col" className="px-3 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="block sm:table-row-group">
            {visible.map((workspace) => (
              <tr
                key={workspace.id}
                className={cn(
                  'grid grid-cols-[minmax(0,1fr)_2.75rem] gap-y-1 border-b border-line py-4 sm:table-row sm:py-0',
                  workspace.id === defaultId && 'bg-periwinkle/20',
                )}
              >
                <th
                  scope="row"
                  className="min-w-0 text-left font-normal sm:w-[42%] sm:px-3 sm:py-3"
                >
                  <Link
                    to={workspacePath(workspace.id)}
                    className="flex min-h-11 items-center gap-3 rounded-lg hover:bg-periwinkle/20"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-periwinkle/55 text-sm font-semibold text-accent-text"
                    >
                      {[...workspace.name][0]}
                    </span>
                    <span className="min-w-0">
                      <h3 className="text-sm font-semibold wrap-anywhere">
                        {workspace.name}
                      </h3>
                      {workspace.id === defaultId ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-accent-text px-2 py-0.5 text-xs font-semibold text-accent-text">
                          <Icon name="check" />
                          Default workspace
                        </span>
                      ) : (
                        <span className="mt-1 block text-xs text-muted">
                          {roleLabels[workspace.role]} workspace
                        </span>
                      )}
                    </span>
                  </Link>
                </th>
                <td className="col-start-1 row-start-2 pl-12 text-xs text-muted sm:px-3 sm:py-3 sm:text-sm sm:text-ink">
                  {roleLabels[workspace.role]}
                </td>
                <td className="hidden px-3 py-3 text-xs text-muted tabular-nums md:table-cell">
                  <time dateTime={workspace.created_at}>
                    {date(workspace.created_at)}
                  </time>
                </td>
                <td className="col-start-1 row-start-3 pl-12 text-xs text-muted tabular-nums sm:px-3 sm:py-3">
                  <span className="sm:sr-only">Updated </span>
                  <time dateTime={workspace.updated_at}>
                    {date(workspace.updated_at)}
                  </time>
                </td>
                <td className="col-start-2 row-start-1 align-middle sm:w-14 sm:px-3 sm:py-3">
                  {renderActions(workspace)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
