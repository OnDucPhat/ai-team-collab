import type { Member } from './types'

export const channels = [
  'general',
  'sprint-planning',
  'design',
  'development',
  'random',
]

export const members = [
  { name: 'Maya Patel', initials: 'MP', color: 'coral' },
  { name: 'Alex Chen', initials: 'AC', color: 'blue' },
  { name: 'Jordan Kim', initials: 'JK', color: 'mint' },
  { name: 'Taylor Brooks', initials: 'TB', color: 'lilac' },
] as const satisfies readonly Member[]

export const overviewMessages = [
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
  {
    member: members[0],
    time: '10:19 AM',
    text: 'Sounds good! I’ll have a draft by Friday.',
  },
] as const

export const keyDecisions = [
  'Onboarding flow ready for review',
  'Update docs before handoff',
  'Share progress in this channel',
]

export const boardColumns = [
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
