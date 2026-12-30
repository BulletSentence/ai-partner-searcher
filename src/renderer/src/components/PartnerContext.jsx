import { listPaths } from '../contextSources'

const MAX_PROJECTS = 5

function SourceState({ state }) {
  if (!state) return null
  return <p className={`partner-source-state is-${state.state}`}>{state.text}</p>
}

/** The partner's sources: project folders and Obsidian, both optional and independent. */
function PartnerContext({ context, states, onChange, onClose }) {
  const projects = listPaths(context.projectPaths)

  const addProjects = async () => {
    const result = await window.api.selectFolders(true, MAX_PROJECTS)
    if (result?.canceled || !result?.filePaths?.length) return
    const paths = [...new Set([...projects, ...result.filePaths])].slice(0, MAX_PROJECTS)
    onChange({ partnerProjectPaths: paths.join('\n'), partnerUseProjects: true })
  }

  const removeProject = (path) => {
    const paths = projects.filter((item) => item !== path)
    onChange({
      partnerProjectPaths: paths.join('\n'),
      ...(paths.length ? {} : { partnerUseProjects: false })
    })
  }

  const chooseVault = async () => {
    const result = await window.api.selectFolders(false)
    if (result?.canceled || !result?.filePaths?.length) return
    onChange({ partnerVaultPath: result.filePaths[0], partnerUseObsidian: true })
  }

  return (
    <section className="partner-context" aria-label="Contexto do parceiro">
      <div className="partner-context-header">
        <h3>Contexto</h3>
        <button type="button" className="modal-button" onClick={onClose}>
          Fechar
        </button>
      </div>
      <p className="partner-context-note">
        Tudo opcional. Sem nenhuma fonte, o parceiro responde só com o que está na tela. Com alguma
        ligada, cada resposta faz duas consultas à IA e leva os trechos encontrados.
      </p>

      <div className="partner-source">
        <label className="settings-check">
          <input
            type="checkbox"
            checked={context.useProjects && projects.length > 0}
            onChange={(event) => {
              // With no folder yet, turning it on starts by choosing one.
              if (event.target.checked && !projects.length) addProjects()
              else onChange({ partnerUseProjects: event.target.checked })
            }}
          />
          Pastas de projeto (índice local)
        </label>
        {projects.map((path) => (
          <div key={path} className="partner-folder">
            <span title={path}>{path}</span>
            <button
              type="button"
              className="partner-icon-button is-close"
              aria-label={`Remover ${path}`}
              onClick={() => removeProject(path)}
            >
              ✕
            </button>
          </div>
        ))}
        {projects.length < MAX_PROJECTS && (
          <button type="button" className="modal-button" onClick={addProjects}>
            {projects.length ? 'Adicionar pasta' : 'Escolher pastas'}
          </button>
        )}
        {context.useProjects && projects.length > 0 && <SourceState state={states.projects} />}
      </div>

      <div className="partner-source">
        <label className="settings-check">
          <input
            type="checkbox"
            checked={Boolean(context.useObsidian && context.vaultPath)}
            onChange={(event) => {
              if (event.target.checked && !context.vaultPath) chooseVault()
              else onChange({ partnerUseObsidian: event.target.checked })
            }}
          />
          Obsidian (MCP)
        </label>
        {context.vaultPath && (
          <div className="partner-folder">
            <span title={context.vaultPath}>{context.vaultPath}</span>
          </div>
        )}
        <button type="button" className="modal-button" onClick={chooseVault}>
          {context.vaultPath ? 'Trocar cofre' : 'Escolher cofre'}
        </button>
        {context.useObsidian && context.vaultPath && <SourceState state={states.obsidian} />}
      </div>
    </section>
  )
}

export default PartnerContext
