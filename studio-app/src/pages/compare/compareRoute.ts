/** Compare route slots A-D; plain functions shared by the Compare page and Run history. */
export type Slot = { project: string; run?: string }
export type Picks = { a?: string; b?: string; projectB?: string; c?: string; projectC?: string; d?: string; projectD?: string }

/** Route slots A-D in order; a cleared slot closes the gap so the compared Runs stay contiguous. */
export function compareSlots(projectId: string, p: Picks): Slot[] {
  return [{ project: projectId, run: p.a }, { project: p.projectB ?? projectId, run: p.b }, { project: p.projectC ?? projectId, run: p.c }, { project: p.projectD ?? projectId, run: p.d }]
}
export function slotsRoute(projectId: string, slots: Slot[]) {
  const [a, b, c, d] = slots.filter(s => s.run)
  return {
    view: 'compare' as const, id: projectId, a: a?.run,
    ...(b ? { b: b.run, projectB: b.project } : {}), ...(c ? { c: c.run, projectC: c.project } : {}), ...(d ? { d: d.run, projectD: d.project } : {}),
  }
}
