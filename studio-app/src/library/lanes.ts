import type { FactorSummary, LibrarySummary, ProjectSummary, StrategySummary } from '../api'

/**
 * The libraries list research lines, not Projects: one factor card per Factor Study and one strategy card per Portfolio
 * Study, as `library.factors` and `library.strategies` publish them. A Project with both lanes is in both libraries.
 */
type Lanes = { library?: LibrarySummary | null }

/** One factor-library card: a Factor Study of a Project. */
export type FactorEntry = { project: ProjectSummary; factor: FactorSummary }
/** One strategy-library card: a Portfolio Study of a Project. */
export type StrategyEntry = { project: ProjectSummary; strategy: StrategySummary }

/** Every factor card of the Workspace, in Project order, then Study order. */
export const factorEntries = (projects: readonly ProjectSummary[]): FactorEntry[] =>
  projects.flatMap((project) => (project.library?.factors ?? []).map((factor) => ({ project, factor })))
/** Every strategy card of the Workspace, in Project order, then Study order. */
export const strategyEntries = (projects: readonly ProjectSummary[]): StrategyEntry[] =>
  projects.flatMap((project) => (project.library?.strategies ?? []).map((strategy) => ({ project, strategy })))

/** A card's key and selector value: its Project and Study. */
export const entryKey = (projectId: string, studyId: string) => `${projectId}/${studyId}`

/** The factor card of `study`; with no Study named, the Project's first Factor Study. Null when there is none. */
export const factorCard = (project: Lanes | null | undefined, study?: string | null): FactorSummary | null => {
  const cards = project?.library?.factors ?? []
  return (study ? cards.find((card) => card.studyId === study) : cards[0]) ?? null
}
/** The strategy card of `study`; with no Study named, the Project's first Portfolio Study. Null when there is none. */
export const strategyCard = (project: Lanes | null | undefined, study?: string | null): StrategySummary | null => {
  const cards = project?.library?.strategies ?? []
  return (study ? cards.find((card) => card.studyId === study) : cards[0]) ?? null
}
