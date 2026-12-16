import type { HistoryDetail, HistoryEntry } from '../types/itemHistory'
import { getHistoryDetails } from './itemHistory'

export interface HistoryTransition {
  timestamp: number
  entry: HistoryEntry
  detail: HistoryDetail
}

const GROUP_FIELD_PATTERN = /grupo|group|assignment|resolutor|asignaci/i
const STATE_FIELD_PATTERN = /estado|state|status/i

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function matchesTarget(value: string | null | undefined, target: string): boolean {
  return normalizeText(value).localeCompare(target, undefined, {
    sensitivity: 'accent',
  }) === 0
}

function isGroupField(fieldName: string): boolean {
  return GROUP_FIELD_PATTERN.test(fieldName)
}

function isStateField(fieldName: string): boolean {
  return STATE_FIELD_PATTERN.test(fieldName)
}

function isTransitionToValue(
  detail: HistoryDetail,
  target: string,
): boolean {
  if (!matchesTarget(detail.newValue, target)) return false
  if (matchesTarget(detail.oldValue, target)) return false
  return true
}

function isTransitionToGroup(
  detail: HistoryDetail,
  groupName: string,
): boolean {
  if (!isGroupField(detail.fieldName)) return false
  return isTransitionToValue(detail, groupName)
}

function isTransitionToState(
  detail: HistoryDetail,
  stateName: string,
): boolean {
  if (!isStateField(detail.fieldName)) return false
  return isTransitionToValue(detail, stateName)
}

function pickEarliestTransition(
  candidates: HistoryTransition[],
): HistoryTransition | null {
  if (candidates.length === 0) return null

  return candidates.reduce((earliest, candidate) => {
    if (candidate.timestamp < earliest.timestamp) return candidate
    if (
      candidate.timestamp === earliest.timestamp &&
      candidate.entry.id < earliest.entry.id
    ) {
      return candidate
    }
    return earliest
  })
}

function collectGroupTransitions(
  entries: HistoryEntry[],
  groupName: string,
): HistoryTransition[] {
  const transitions: HistoryTransition[] = []

  for (const entry of entries) {
    for (const detail of getHistoryDetails(entry)) {
      if (!isTransitionToGroup(detail, groupName)) continue
      transitions.push({ timestamp: entry.created, entry, detail })
    }
  }

  return transitions
}

function displayHistoryValue(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'

  return normalizeText(
    value
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"'),
  )
}

export function formatHistoryTransitionValue(
  value: string | null | undefined,
): string {
  return displayHistoryValue(value)
}

function sortTransitionsChronologically(
  transitions: HistoryTransition[],
): HistoryTransition[] {
  return [...transitions].sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp
    return a.entry.id - b.entry.id
  })
}

export function collectAllStateTransitions(
  entries: HistoryEntry[],
): HistoryTransition[] {
  const transitions: HistoryTransition[] = []

  for (const entry of entries) {
    for (const detail of getHistoryDetails(entry)) {
      if (!isStateField(detail.fieldName)) continue

      const newValue = normalizeText(detail.newValue)
      const oldValue = normalizeText(detail.oldValue)
      if (!newValue) continue
      if (newValue === oldValue) continue

      transitions.push({ timestamp: entry.created, entry, detail })
    }
  }

  return sortTransitionsChronologically(transitions)
}

function collectStateTransitions(
  entries: HistoryEntry[],
  stateName: string,
): HistoryTransition[] {
  const transitions: HistoryTransition[] = []

  for (const entry of entries) {
    for (const detail of getHistoryDetails(entry)) {
      if (!isTransitionToState(detail, stateName)) continue
      transitions.push({ timestamp: entry.created, entry, detail })
    }
  }

  return transitions
}

export function findEarliestGroupTransition(
  entries: HistoryEntry[],
  groupName: string,
): HistoryTransition | null {
  return pickEarliestTransition(collectGroupTransitions(entries, groupName))
}

export function findFirstGroupTransition(
  entries: HistoryEntry[],
  groupName: string,
): HistoryTransition | null {
  return findEarliestGroupTransition(entries, groupName)
}

export function findEarliestStateTransition(
  entries: HistoryEntry[],
  stateName: string,
): HistoryTransition | null {
  return pickEarliestTransition(collectStateTransitions(entries, stateName))
}

/** Timestamp of the latest history entry that moves the ticket state to Closed. */
export function findLatestClosedTimestamp(
  entries: HistoryEntry[],
): number | null {
  let latest: HistoryTransition | null = null

  for (const entry of entries) {
    for (const detail of getHistoryDetails(entry)) {
      if (!isTransitionToState(detail, 'Closed')) continue

      const candidate: HistoryTransition = {
        timestamp: entry.created,
        entry,
        detail,
      }
      if (
        !latest ||
        candidate.timestamp > latest.timestamp ||
        (candidate.timestamp === latest.timestamp &&
          candidate.entry.id > latest.entry.id)
      ) {
        latest = candidate
      }
    }
  }

  return latest?.timestamp ?? null
}

export function findFirstStateTransition(
  entries: HistoryEntry[],
  stateName: string,
): HistoryTransition | null {
  return findEarliestStateTransition(entries, stateName)
}

/**
 * First transition to `stateName` while the ticket's group was `groupName`.
 * Group changes in the same history entry are applied before evaluating state.
 * `fallbackGroupName` is only used when history has no group changes at all
 * (e.g. ticket created already in Mantención).
 */
export function findEarliestStateTransitionInGroup(
  entries: HistoryEntry[],
  stateName: string,
  groupName: string,
  fallbackGroupName?: string | null,
): HistoryTransition | null {
  const sorted = [...entries].sort((a, b) => {
    if (a.created !== b.created) return a.created - b.created
    return a.id - b.id
  })

  let currentGroup =
    inferStartingGroup(sorted) ??
    (normalizeText(fallbackGroupName) || null)
  const candidates: HistoryTransition[] = []

  for (const entry of sorted) {
    const details = getHistoryDetails(entry)

    for (const detail of details) {
      if (!isGroupField(detail.fieldName)) continue

      if (!currentGroup && normalizeText(detail.oldValue)) {
        currentGroup = normalizeText(detail.oldValue)
      }

      if (normalizeText(detail.newValue)) {
        currentGroup = normalizeText(detail.newValue)
      }
    }

    for (const detail of details) {
      if (!isTransitionToState(detail, stateName)) continue
      if (!matchesTarget(currentGroup, groupName)) continue
      candidates.push({ timestamp: entry.created, entry, detail })
    }
  }

  return pickEarliestTransition(candidates)
}

function inferStartingGroup(entries: HistoryEntry[]): string | null {
  let earliest: {
    timestamp: number
    id: number
    oldValue: string
  } | null = null

  for (const entry of entries) {
    for (const detail of getHistoryDetails(entry)) {
      if (!isGroupField(detail.fieldName)) continue
      const oldValue = normalizeText(detail.oldValue)
      if (!oldValue) continue

      if (
        !earliest ||
        entry.created < earliest.timestamp ||
        (entry.created === earliest.timestamp && entry.id < earliest.id)
      ) {
        earliest = {
          timestamp: entry.created,
          id: entry.id,
          oldValue,
        }
      }
    }
  }

  return earliest?.oldValue ?? null
}

/**
 * Initial date for AFC report:
 * - if the ticket ever went to Consultoría AFC → that first group transition
 * - otherwise → first In Progress while in Mantención
 */
export function findReportInitialTransition(
  entries: HistoryEntry[],
  consultoriaGroup: string,
  mantencionGroup: string,
  inProgressState: string,
  currentGroupName?: string | null,
): HistoryTransition | null {
  const consultoriaTransition = findEarliestGroupTransition(
    entries,
    consultoriaGroup,
  )
  if (consultoriaTransition) return consultoriaTransition

  return findEarliestStateTransitionInGroup(
    entries,
    inProgressState,
    mantencionGroup,
    currentGroupName,
  )
}
