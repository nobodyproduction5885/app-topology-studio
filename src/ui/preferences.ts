/** Presentation-only selection. It never grants import, write, or execution authority. */
export const LAST_WORKSPACE_KEY = 'nobodyworld.topology.last-workspace.v1';
export function chooseWorkspace(ids: string[], requested: string | null): string | null {
  return requested && ids.includes(requested) ? requested : ids[0] ?? null;
}
export function readLastWorkspace(): string | null {
  try { return localStorage.getItem(LAST_WORKSPACE_KEY); } catch { return null; }
}
export function rememberWorkspace(id: string): void {
  try { localStorage.setItem(LAST_WORKSPACE_KEY, id); } catch { /* Core documents remain in IndexedDB. */ }
}
