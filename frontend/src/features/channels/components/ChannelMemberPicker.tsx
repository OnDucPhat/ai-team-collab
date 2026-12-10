import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import type { MemberCandidate } from '../channelsApi'

export type ChannelMemberPickerProps = {
  candidates: MemberCandidate[]
  disabled: boolean
  onSelect: (member: MemberCandidate) => void
}

export function ChannelMemberPicker({
  candidates,
  disabled,
  onSelect,
}: ChannelMemberPickerProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const matches = candidates.filter((member) =>
    member.display_name
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  )
  const activeMember = matches[active]

  useEffect(() => {
    if (open && active >= 0)
      document
        .getElementById(`${id}-option-${active}`)
        ?.scrollIntoView?.({ block: 'nearest' })
  }, [active, open, id])

  function select(member: MemberCandidate) {
    if (disabled) return
    setQuery('')
    setOpen(false)
    setActive(-1)
    onSelect(member)
  }

  return (
    <div className="mt-5">
      <label htmlFor={id} className="text-sm font-semibold">
        Add member
      </label>
      <p id={`${id}-help`} className="mt-1 text-sm text-muted">
        Search workspace members. Use arrow keys to choose and Enter to add.
      </p>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={
          open && activeMember ? `${id}-option-${active}` : undefined
        }
        aria-describedby={`${id}-help`}
        autoComplete="off"
        value={query}
        disabled={disabled}
        className="mt-2 min-h-11 w-full rounded-lg border border-muted bg-paper px-3 text-ink disabled:opacity-60"
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false)
          setActive(-1)
        }}
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault()
            setOpen(true)
            setActive((current) =>
              matches.length
                ? event.key === 'ArrowDown'
                  ? (current + 1) % matches.length
                  : current <= 0
                    ? matches.length - 1
                    : current - 1
                : -1,
            )
          } else if (open && ['Home', 'End'].includes(event.key)) {
            event.preventDefault()
            setActive(event.key === 'Home' ? 0 : matches.length - 1)
          } else if (event.key === 'Enter' && open && activeMember) {
            event.preventDefault()
            select(activeMember)
          } else if (event.key === 'Escape' && open) {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
            setActive(-1)
          }
        }}
      />
      {open && (
        <>
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label="Available workspace members"
            className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-muted bg-paper p-1"
          >
            {matches.map((member, index) => (
              <li
                key={member.user_id}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={active === index}
                className={cn(
                  'min-h-11 cursor-pointer rounded-md px-3 py-3 text-sm wrap-anywhere',
                  active === index && 'bg-periwinkle/30',
                )}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(member)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    select(member)
                  }
                }}
              >
                {member.display_name}
              </li>
            ))}
          </ul>
          <p role="status" className="mt-2 text-sm text-muted">
            {matches.length
              ? `${matches.length} available ${matches.length === 1 ? 'member' : 'members'}.`
              : 'No matching workspace members.'}
          </p>
        </>
      )}
    </div>
  )
}
