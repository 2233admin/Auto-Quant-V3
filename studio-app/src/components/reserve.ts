import { useEffect } from 'react'

/**
 * How many rows to reserve for a list whose length is not known yet. While `count` is null (still loading) it returns
 * the length the list had last time on this browser (or `fallback`), so the placeholder rows take the space the real
 * rows will take and nothing below them moves when the data arrives. Once `count` is known it is remembered.
 */
export function useReservedRows(key: string, count: number | null, fallback: number, max = 50): number {
  useEffect(() => {
    if (count === null) return
    try { localStorage.setItem(`aq-reserve:${key}`, String(count)) } catch { /* Storage is optional. */ }
  }, [key, count])
  if (count !== null) return count
  try {
    const n = Number(localStorage.getItem(`aq-reserve:${key}`) ?? fallback)
    return Number.isInteger(n) && n >= 0 && n <= max ? n : fallback
  } catch {
    return fallback
  }
}
