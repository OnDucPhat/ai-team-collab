import type { SummaryRange, SummarySections } from './channelAiApi'

export const summarySections = [
  ['decisions', 'Decisions made'],
  ['open_tasks', 'Open tasks'],
  ['unanswered_questions', 'Unanswered questions'],
] as const satisfies readonly (readonly [keyof SummarySections, string])[]

export const summaryRanges = [
  ['24h', 'Last 24 hours'],
  ['3d', 'Last 3 days'],
  ['7d', 'Last 7 days'],
] as const satisfies readonly (readonly [SummaryRange, string])[]
