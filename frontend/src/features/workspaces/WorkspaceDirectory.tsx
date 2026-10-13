import { useState, type ReactNode } from 'react'
import type { Workspace } from './workspacesApi'

export type WorkspaceDirectoryProps = {
  workspaces: Workspace[]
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
      <div className="mb-5 flex flex-wrap gap-4">
        <label className="min-w-0 flex-1 text-sm font-semibold">
          Search workspaces
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            className="mt-2 min-h-11 w-full rounded-lg border border-muted bg-paper px-3 text-ink"
          />
        </label>
        <label className="text-sm font-semibold">
          Sort workspaces
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="mt-2 block min-h-11 rounded-lg border border-muted bg-paper px-3 text-ink"
          >
            <option value="name">Name A–Z</option>
            <option value="updated">Recently updated</option>
          </select>
        </label>
      </div>
      {workspaces.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line p-8">
          <h3 className="text-lg font-semibold">No workspaces yet.</h3>
          <p className="mt-3 leading-relaxed text-muted">
            Create your first workspace to give your team a place to get
            started.
          </p>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-line p-6">
          <p>No matching workspaces.</p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-3 min-h-11 font-semibold text-accent-text"
          >
            Clear search
          </button>
        </div>
      ) : (
        <div
          className="max-w-full overflow-x-auto rounded-xl border border-line"
          tabIndex={0}
          role="region"
          aria-label="Scrollable workspace directory"
        >
          <table
            aria-label="Workspace directory"
            className="w-full border-collapse text-left text-sm"
          >
            <thead className="border-b border-line bg-periwinkle/20">
              <tr>
                {[
                  'Workspace',
                  'Your role',
                  'Created',
                  'Updated',
                  'Actions',
                ].map((label) => (
                  <th
                    key={label}
                    scope="col"
                    className="px-4 py-4 font-semibold"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((workspace) => (
                <tr
                  key={workspace.id}
                  className="border-b border-line last:border-0"
                >
                  <th
                    scope="row"
                    className="max-w-64 min-w-40 px-4 py-5 align-top"
                  >
                    <h3 className="text-lg font-semibold wrap-anywhere">
                      {workspace.name}
                    </h3>
                    <a
                      href={`/app/workspaces/${encodeURIComponent(workspace.id)}/members`}
                      className="mt-3 inline-flex min-h-11 items-center font-semibold text-accent-text"
                    >
                      View members
                      <span className="sr-only"> of {workspace.name}</span>
                    </a>
                  </th>
                  <td className="px-4 py-5 align-top">
                    {roleLabels[workspace.role]}
                  </td>
                  <td className="px-4 py-5 align-top whitespace-nowrap">
                    <time dateTime={workspace.created_at}>
                      {date(workspace.created_at)}
                    </time>
                  </td>
                  <td className="px-4 py-5 align-top whitespace-nowrap">
                    <time dateTime={workspace.updated_at}>
                      {date(workspace.updated_at)}
                    </time>
                  </td>
                  <td className="min-w-44 px-4 py-5 align-top">
                    {renderActions(workspace)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
