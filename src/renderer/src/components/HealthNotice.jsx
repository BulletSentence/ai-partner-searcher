/** What is not working right now (AI keys, Obsidian) and what that means for the answers. */
function HealthNotice({ health, isChecking = false, onRetry, onSettings }) {
  if (!health || (!health.problems.length && !health.obsidian)) return null
  const isBlocked = !health.canAnswer
  return (
    <div className={`health-notice${isBlocked ? ' is-blocked' : ''}`} role="alert">
      <div className="health-notice-text">
        {health.problems.length > 0 && (
          <p>
            {isBlocked && <strong>A IA não vai responder. </strong>}
            {health.problems.join(' ')}
            {!isBlocked && ` Enquanto isso, as respostas usam ${health.answeringWith}.`}
          </p>
        )}
        {health.obsidian && <p>{health.obsidian} As respostas usam só o índice local.</p>}
      </div>
      {(onRetry || onSettings) && (
        <div className="health-notice-actions">
          {onSettings && health.problems.length > 0 && (
            <button type="button" className="modal-button" onClick={onSettings}>
              Configurações
            </button>
          )}
          {onRetry && (
            <button type="button" className="modal-button" disabled={isChecking} onClick={onRetry}>
              {isChecking ? 'Verificando…' : 'Verificar de novo'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default HealthNotice
