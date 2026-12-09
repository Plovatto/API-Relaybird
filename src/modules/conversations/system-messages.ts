export const SYSTEM_MESSAGE_KEYS = ['handoff_requested', 'closed_by_visitor'] as const;

export type SystemMessageKey = (typeof SYSTEM_MESSAGE_KEYS)[number];
