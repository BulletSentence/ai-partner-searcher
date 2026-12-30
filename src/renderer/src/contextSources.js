export const listPaths = (value) =>
  String(value || '')
    .split('\n')
    .map((path) => path.trim())
    .filter(Boolean)

/** Short text for the button that opens the panel. */
export function contextSummary({ useProjects, projectPaths, useObsidian, vaultPath }) {
  const active = [
    useProjects && listPaths(projectPaths).length > 0 && 'pastas',
    useObsidian && vaultPath && 'Obsidian'
  ].filter(Boolean)
  return active.length ? active.join(' + ') : 'nenhum'
}
