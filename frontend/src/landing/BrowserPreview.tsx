import type { ReactNode } from 'react'
import './BrowserPreview.css'

type PreviewView = 'overview' | 'context' | 'review' | 'board'

type BrowserPreviewProps = {
  view: PreviewView
  label: string
}

const members = [
  { name: 'Maya Patel', initials: 'MP', color: 'coral' },
  { name: 'Alex Chen', initials: 'AC', color: 'blue' },
  { name: 'Jordan Kim', initials: 'JK', color: 'mint' },
  { name: 'Taylor Brooks', initials: 'TB', color: 'lilac' },
] as const

function Avatar({ initials, color }: { initials: string; color: string }) {
  return <span className={`preview-avatar preview-avatar--${color}`}>{initials}</span>
}

const dot = (cx: number, cy: number) => (
  <circle cx={cx} cy={cy} r="1" fill="currentColor" stroke="none" />
)

const iconPaths = {
  back: (
    <>
      <path d="m11.5 4.5-5.5 5.5 5.5 5.5" />
      <path d="M6.5 10H17" />
    </>
  ),
  forward: (
    <>
      <path d="m8.5 4.5 5.5 5.5-5.5 5.5" />
      <path d="M13.5 10H3" />
    </>
  ),
  reload: (
    <>
      <path d="M16.5 8.2A6.7 6.7 0 1 0 17 11" />
      <path d="M16.5 3.8v4.5H12" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="9" width="9" height="7" rx="1.4" />
      <path d="M7.5 9V6.5a2.5 2.5 0 0 1 5 0V9" />
    </>
  ),
  close: <path d="M5 5l10 10M15 5 5 15" />,
  plus: <path d="M10 4v12M4 10h12" />,
  menu: (
    <>
      {dot(10, 4.5)}
      {dot(10, 10)}
      {dot(10, 15.5)}
    </>
  ),
  more: (
    <>
      {dot(4.5, 10)}
      {dot(10, 10)}
      {dot(15.5, 10)}
    </>
  ),
  chevron: <path d="m6 8 4 4 4-4" />,
  search: (
    <>
      <circle cx="8.8" cy="8.8" r="5.3" />
      <path d="m12.8 12.8 3.7 3.7" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 11 5.6 4.5h8.8l2.1 6.5v3.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M3.5 11h3.8l1 2h3.4l1-2h3.8" />
    </>
  ),
  smile: (
    <>
      <circle cx="10" cy="10" r="6.8" />
      <path d="M7.2 11.6a3.3 3.3 0 0 0 5.6 0" />
      {dot(7.6, 8)}
      {dot(12.4, 8)}
    </>
  ),
  attach: (
    <path d="m15.8 9.4-5.9 5.9a3.6 3.6 0 0 1-5.1-5.1l6.2-6.2a2.4 2.4 0 0 1 3.4 3.4l-6.1 6.1a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6" />
  ),
  send: <path d="M16.5 10 4 4.2l2.3 5.8L4 15.8z" fill="currentColor" />,
  members: (
    <>
      <circle cx="7.5" cy="7" r="2.7" />
      <path d="M2.8 16a4.7 4.7 0 0 1 9.4 0" />
      <path d="M12.6 4.6a2.6 2.6 0 0 1 0 4.9M14.3 11.6a4.7 4.7 0 0 1 2.9 4.4" />
    </>
  ),
  file: (
    <>
      <path d="M5.5 2.8h6l3.8 3.8v9.4a1.2 1.2 0 0 1-1.2 1.2H5.5a1.2 1.2 0 0 1-1.2-1.2V4a1.2 1.2 0 0 1 1.2-1.2z" />
      <path d="M11.3 2.8v4h4" />
    </>
  ),
  document: (
    <>
      <rect x="4" y="3" width="12" height="14" rx="1.6" />
      <path d="M7 7h6M7 10h6M7 13h3.5" />
    </>
  ),
  check: <path d="m4.8 10.4 3.3 3.3 7.1-7.4" />,
  spark: (
    <path
      d="M10 2.5c.5 4.2 3.3 7 7.5 7.5-4.2.5-7 3.3-7.5 7.5-.5-4.2-3.3-7-7.5-7.5 4.2-.5 7-3.3 7.5-7.5z"
      fill="currentColor"
    />
  ),
} satisfies Record<string, ReactNode>

function Icon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg
      className="preview-icon"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name]}
    </svg>
  )
}

function BrowserChrome() {
  return (
    <div className="preview-chrome">
      <div className="preview-tab-strip">
        <span className="preview-window-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="preview-tab">
          <span className="preview-tab-mark">
            <i />
          </span>
          6Agents{' '}
          <span className="preview-tab-close">
            <Icon name="close" />
          </span>
        </span>
        <span className="preview-new-tab">
          <Icon name="plus" />
        </span>
      </div>
      <div className="preview-toolbar">
        <span className="preview-toolbar-controls">
          <Icon name="back" />
          <Icon name="forward" />
          <Icon name="reload" />
        </span>
        <span className="preview-address">
          <Icon name="lock" /> <span>6agents.local/workspace/acme</span>
        </span>
        <span className="preview-toolbar-menu">
          <Icon name="menu" />
        </span>
      </div>
    </div>
  )
}

function WorkspaceSidebar({ view }: { view: PreviewView }) {
  return (
    <aside className="preview-sidebar">
      <div className="preview-workspace-title">
        <span className="preview-workspace-icon">A</span>
        <strong>Acme Project</strong>
        <span className="preview-chevron">
          <Icon name="chevron" />
        </span>
      </div>
      <div className="preview-sidebar-link">
        <Icon name="search" /> Search
      </div>
      <div className="preview-sidebar-link">
        <Icon name="inbox" /> Inbox <small>3</small>
      </div>
      <p className="preview-sidebar-label">Channels</p>
      {['general', 'sprint-planning', 'design', 'development', 'random'].map((channel) => (
        <div
          className={`preview-channel${(view === 'overview' && channel === 'general') || (view !== 'overview' && channel === 'sprint-planning') ? ' is-active' : ''}`}
          key={channel}
        >
          <span>#</span> {channel}
        </div>
      ))}
      <p className="preview-sidebar-label preview-sidebar-label--team">Team</p>
      {members.map((member) => (
        <div className="preview-person" key={member.name}>
          <Avatar initials={member.initials} color={member.color} />
          {member.name}
        </div>
      ))}
      <div className="preview-invite">
        <Icon name="plus" /> Invite members
      </div>
    </aside>
  )
}

const overviewMessages = [
  {
    member: members[0],
    time: '10:14 AM',
    text: 'The new onboarding flow looks great! Should we ship this in the next sprint?',
  },
  {
    member: members[1],
    time: '10:16 AM',
    text: 'Yes, let’s do it. We also need to update the docs and prepare the announcement.',
  },
  {
    member: members[2],
    time: '10:18 AM',
    text: 'I can take the docs. Maya can you work on the announcement draft?',
  },
  { member: members[0], time: '10:19 AM', text: 'Sounds good! I’ll have a draft by Friday.' },
] as const

const keyDecisions = [
  'Onboarding flow ready for review',
  'Update docs before handoff',
  'Share progress in this channel',
]

function Message({
  member,
  time,
  text,
}: {
  member: (typeof members)[number]
  time: string
  text: string
}) {
  return (
    <div className="preview-message">
      <Avatar initials={member.initials} color={member.color} />
      <div>
        <div className="preview-message-meta">
          <strong>{member.name}</strong>
          <time>{time}</time>
        </div>
        <p>{text}</p>
      </div>
    </div>
  )
}

function Composer({ channel }: { channel: string }) {
  return (
    <div className="preview-composer">
      <span>Message #{channel}</span>
      <div>
        <span>
          <Icon name="plus" />
          <Icon name="smile" />@<Icon name="attach" />
        </span>
        <b>
          <Icon name="send" />
        </b>
      </div>
    </div>
  )
}

function Conversation({ view }: { view: PreviewView }) {
  const context = view === 'context'
  const review = view === 'review'
  const channel = context || review ? 'sprint-planning' : 'general'

  return (
    <section className="preview-conversation">
      <div className="preview-channel-header">
        <div>
          <strong># &nbsp;{channel}</strong>
          <small>
            {context || review
              ? 'Planning the next release together'
              : 'Team updates, decisions and questions'}
          </small>
        </div>
        <span>
          <span>
            <Icon name="members" />4
          </span>
          <Icon name="chevron" />
          <Icon name="more" />
        </span>
      </div>
      <div className="preview-message-list">
        {context ? (
          <>
            <div className="preview-date">Today · Sprint planning</div>
            <Message
              member={members[0]}
              time="9:42 AM"
              text="The onboarding flow is ready for review. I shared the latest wireframes below."
            />
            <div className="preview-file">
              <span>
                <Icon name="file" />
              </span>
              <div>
                <strong>Onboarding-flow.fig</strong>
                <small>Shared by Maya · 2.4 MB</small>
              </div>
            </div>
            <Message
              member={members[1]}
              time="9:48 AM"
              text="Looks good. Let’s update the docs before we hand this off."
            />
            <Message
              member={members[2]}
              time="9:51 AM"
              text="I’ll handle the documentation and post an update here."
            />
          </>
        ) : review ? (
          <>
            <div className="preview-date">Today · Sprint planning</div>
            <Message
              member={members[0]}
              time="10:14 AM"
              text="Should we ship the new onboarding flow in the next sprint?"
            />
            <Message
              member={members[1]}
              time="10:16 AM"
              text="Yes. We need to update the docs and prepare the announcement."
            />
            <Message member={members[2]} time="10:18 AM" text="I can take the documentation." />
            <div className="preview-decision">
              <span>
                <Icon name="check" />
              </span>
              <div>
                <strong>Decision captured</strong>
                <small>Ship the onboarding flow next sprint</small>
              </div>
            </div>
          </>
        ) : (
          overviewMessages.map((message, index) => <Message {...message} key={index} />)
        )}
      </div>
      <Composer channel={channel} />
    </section>
  )
}

function AiPanel({ view }: { view: PreviewView }) {
  const context = view === 'context'
  const review = view === 'review'

  return (
    <aside className="preview-ai-panel">
      <div className="preview-ai-tabs">
        <strong>AI</strong>
        <span>Tasks</span>
        <span>Details</span>
      </div>
      {review ? (
        <div className="preview-panel-card preview-panel-card--review">
          <h4>
            <span className="preview-spark">
              <Icon name="spark" />
            </span>{' '}
            Review suggested tasks
          </h4>
          <p>
            AI found these next steps in your conversation. Select the ones to add to your board.
          </p>
          <div className="preview-task-option is-selected">
            <span className="preview-check">
              <Icon name="check" />
            </span>
            <div>
              Update onboarding documentation<small>Jordan Kim · To do</small>
            </div>
          </div>
          <div className="preview-task-option is-selected">
            <span className="preview-check">
              <Icon name="check" />
            </span>
            <div>
              Draft product announcement<small>Maya Patel · To do</small>
            </div>
          </div>
          <div className="preview-task-option">
            <span className="preview-check" />
            <div>
              Ship onboarding flow next sprint<small>Unassigned · To do</small>
            </div>
          </div>
          <div className="preview-panel-actions">
            <span>Dismiss</span>
            <strong>Add 2 to board</strong>
          </div>
        </div>
      ) : (
        <>
          <div className="preview-panel-card">
            <h4>
              <span className="preview-document">
                <Icon name="document" />
              </span>{' '}
              Conversation summary
            </h4>
            <p>
              {context
                ? 'The team reviewed the onboarding flow and agreed to update the documentation before handoff.'
                : 'The team decided to ship the new onboarding flow next sprint. Jordan will update the docs and Maya will draft the announcement.'}
            </p>
            <small>Last updated {context ? '9:52 AM' : '10:19 AM'}</small>
          </div>
          <div className="preview-panel-card">
            <h4>
              <span className="preview-spark">
                <Icon name="spark" />
              </span>{' '}
              {context ? 'Key decisions' : 'Suggested tasks'}
            </h4>
            {context ? (
              keyDecisions.map((decision) => (
                <div className="preview-key-point" key={decision}>
                  <Icon name="check" />
                  {decision}
                </div>
              ))
            ) : (
              <>
                <div className="preview-task-option">
                  <span className="preview-check" />
                  <div>
                    Update documentation for onboarding flow<small>Assignee: Jordan Kim</small>
                  </div>
                </div>
                <div className="preview-task-option">
                  <span className="preview-check" />
                  <div>
                    Draft product announcement<small>Assignee: Maya Patel</small>
                  </div>
                </div>
                <div className="preview-task-option">
                  <span className="preview-check" />
                  <div>Ship onboarding flow next sprint</div>
                </div>
                <div className="preview-panel-actions">
                  <span>Dismiss all</span>
                  <strong>Add to board</strong>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  )
}

const boardColumns = [
  {
    title: 'To do',
    tasks: [
      ['Draft product announcement', members[0]],
      ['Update documentation', members[2]],
      ['Design settings page', members[3]],
    ],
  },
  {
    title: 'In progress',
    tasks: [
      ['Build onboarding flow', members[1]],
      ['QA and testing', members[2]],
    ],
  },
  {
    title: 'Done',
    tasks: [
      ['User research summary', members[0]],
      ['Create wireframes', members[3]],
    ],
  },
] as const

function Board() {
  return (
    <section className="preview-board">
      <div className="preview-board-heading">
        <div>
          <strong># &nbsp;sprint-planning</strong>
          <small>Plan, discuss and track this sprint</small>
        </div>
        <span>
          <span>
            <Icon name="plus" />
            New task
          </span>
          <span>
            View: Sprint 1<Icon name="chevron" />
          </span>
        </span>
      </div>
      <div className="preview-board-tabs">
        <span>Chat</span>
        <span>Tasks</span>
        <strong>Kanban</strong>
      </div>
      <div className="preview-board-columns">
        {boardColumns.map((column) => (
          <div className="preview-board-column" key={column.title}>
            <h4>
              {column.title} <small>{column.tasks.length}</small>
            </h4>
            {column.tasks.map(([title, member]) => (
              <div className="preview-board-card" key={title}>
                <strong>{title}</strong>
                <span>
                  <Avatar initials={member.initials} color={member.color} />
                  {member.name}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}

export function BrowserPreview({ view, label }: BrowserPreviewProps) {
  return (
    <div className={`browser-preview browser-preview--${view}`} role="img" aria-label={label}>
      <BrowserChrome />
      <div className="preview-workspace">
        <WorkspaceSidebar view={view} />
        {view === 'board' ? (
          <Board />
        ) : (
          <>
            <Conversation view={view} />
            <AiPanel view={view} />
          </>
        )}
      </div>
    </div>
  )
}
