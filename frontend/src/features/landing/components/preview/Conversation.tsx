import { Icon } from '@/components/Icon'
import { Avatar } from './Avatar'
import { members, overviewMessages } from './previewData'
import type { Member, PreviewView } from './types'

type MessageProps = {
  member: Member
  time: string
  text: string
}

function Message({ member, time, text }: MessageProps) {
  return (
    <div className="flex items-start gap-[0.75em]">
      <Avatar member={member} className="mt-[0.1em] w-[2.7em]" />
      <div className="min-w-0">
        <div className="flex items-baseline gap-[0.9em]">
          <strong className="text-[0.9em]">{member.name}</strong>
          <time className="text-[0.68em] text-[#8993a7]">{time}</time>
        </div>
        <p className="mt-[0.24em] leading-[1.38]">{text}</p>
      </div>
    </div>
  )
}

function Composer({ channel }: { channel: string }) {
  return (
    <div className="mx-[1.25em] mb-[1.15em] flex min-h-[17%] flex-col justify-between rounded-[0.6em] border border-[#d6dfeb] p-[0.85em] text-[#8b96aa] [&_svg]:size-[1em]">
      <span>Message #{channel}</span>
      <div className="flex items-center justify-between text-[1.25em] text-[#415068]">
        <span className="flex items-center gap-[0.8em]">
          <Icon name="plus" />
          <Icon name="smile" />@<Icon name="attach" />
        </span>
        <b className="grid aspect-square w-[2.2em] place-items-center rounded-[50%] bg-cobalt text-[0.9em] text-white">
          <Icon name="send" />
        </b>
      </div>
    </div>
  )
}

type ConversationProps = {
  view: Exclude<PreviewView, 'board'>
}

export function Conversation({ view }: ConversationProps) {
  const channel = view === 'overview' ? 'general' : 'sprint-planning'

  return (
    <section className="flex min-w-0 flex-col overflow-hidden border-r border-[#e0e6ee] bg-white">
      <div className="flex min-h-[13%] items-center justify-between border-b border-[#e0e6ee] px-[1.45em] [&_svg]:size-[1em]">
        <div>
          <strong className="block text-[1.25em]"># &nbsp;{channel}</strong>
          <small className="mt-[0.18em] block text-[0.83em] text-[#738098]">
            {view === 'overview'
              ? 'Team updates, decisions and questions'
              : 'Planning the next release together'}
          </small>
        </div>
        <span className="flex items-center gap-[0.7em] text-[1.1em] whitespace-nowrap">
          <span className="flex items-center gap-[0.3em]">
            <Icon name="members" />4
          </span>
          <Icon name="chevron" />
          <Icon name="more" />
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-[1.15em] overflow-hidden px-[1.4em] pt-[1.55em] pb-[0.5em]">
        {view === 'context' ? (
          <>
            <div className="self-center text-[0.8em] text-[#8c96a9]">
              Today · Sprint planning
            </div>
            <Message
              member={members[0]}
              time="9:42 AM"
              text="The onboarding flow is ready for review. I shared the latest wireframes below."
            />
            <div className="ml-[3.4em] flex items-center gap-[1em] rounded-[0.5em] border border-[#e0e6ef] p-[0.85em]">
              <span className="text-[1.5em] text-cobalt">
                <Icon name="file" />
              </span>
              <div>
                <strong className="block">Onboarding-flow.fig</strong>
                <small className="mt-[0.3em] block text-[smaller] text-[#8893a6]">
                  Shared by Maya · 2.4 MB
                </small>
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
        ) : view === 'review' ? (
          <>
            <div className="self-center text-[0.8em] text-[#8c96a9]">
              Today · Sprint planning
            </div>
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
            <Message
              member={members[2]}
              time="10:18 AM"
              text="I can take the documentation."
            />
            <div className="ml-[3.4em] flex items-center gap-[1em] rounded-[0.5em] border border-[#e0e6ef] bg-[#f5f8fe] p-[0.85em]">
              <span className="text-[1.5em] text-cobalt">
                <Icon name="check" />
              </span>
              <div>
                <strong className="block">Decision captured</strong>
                <small className="mt-[0.3em] block text-[smaller] text-[#8893a6]">
                  Ship the onboarding flow next sprint
                </small>
              </div>
            </div>
          </>
        ) : (
          overviewMessages.map((message) => (
            <Message {...message} key={message.time} />
          ))
        )}
      </div>
      <Composer channel={channel} />
    </section>
  )
}
