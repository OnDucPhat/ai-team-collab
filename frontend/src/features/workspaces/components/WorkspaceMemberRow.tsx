import { useState } from 'react'
import { Button } from '@/components/Button'
import type { WorkspaceMember, WorkspaceRole } from '../membersApi'

export type WorkspaceMemberRowProps = {
  member: WorkspaceMember
  isSelf: boolean
  canManage: boolean
  pending: boolean
  onRoleChange: (member: WorkspaceMember, role: WorkspaceRole) => void
}

export function WorkspaceMemberRow({
  member,
  isSelf,
  canManage,
  pending,
  onRoleChange,
}: WorkspaceMemberRowProps) {
  const [role, setRole] = useState(member.role)
  return (
    <li className="rounded-2xl border border-line p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold wrap-anywhere">
            {member.display_name}
            {isSelf ? ' (you)' : ''}
          </h2>
          <p className="mt-1 text-sm text-muted capitalize">{member.role}</p>
        </div>
        {canManage && !isSelf && (
          <form
            className="flex w-full flex-wrap items-end gap-3 sm:w-auto"
            onSubmit={(event) => {
              event.preventDefault()
              if (!pending && role !== member.role) onRoleChange(member, role)
            }}
          >
            <div>
              <label
                htmlFor={`role-${member.user_id}`}
                className="block text-sm font-medium"
              >
                Role for {member.display_name}
              </label>
              <select
                id={`role-${member.user_id}`}
                value={role}
                disabled={pending}
                onChange={(event) =>
                  setRole(event.target.value as WorkspaceRole)
                }
                className="mt-2 min-h-11 rounded-lg border border-muted bg-paper px-3 text-ink focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-accent-text"
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
                <option value="owner">Owner</option>
              </select>
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={pending || role === member.role}
              aria-label={`Save role for ${member.display_name}`}
            >
              Save role
            </Button>
          </form>
        )}
      </div>
    </li>
  )
}
