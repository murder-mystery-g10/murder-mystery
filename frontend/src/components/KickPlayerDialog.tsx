import { useRef, useState } from 'react'
import { InvestigationDialog } from './InvestigationDialog'

interface KickPlayerDialogProps {
  playerName: string
  onCancel: () => void
  onConfirm: () => Promise<void>
  onSuccess: () => void
}

export function KickPlayerDialog({
  playerName,
  onCancel,
  onConfirm,
  onSuccess,
}: KickPlayerDialogProps) {
  const submitting = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    if (submitting.current) return
    submitting.current = true
    setPending(true)
    setError(null)
    try {
      await onConfirm()
      onSuccess()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not remove the player.')
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <InvestigationDialog
      title={`Kick ${playerName}?`}
      onClose={() => {
        if (!submitting.current) onCancel()
      }}
    >
      <p>Remove {playerName} from this lobby?</p>
      {pending && <p role="status">Removing {playerName}…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="lobby-kick-actions">
        <button
          type="button"
          className="btn-order btn-order-secondary"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn-order btn-order-primary"
          disabled={pending}
          onClick={confirm}
        >
          Confirm kick
        </button>
      </div>
    </InvestigationDialog>
  )
}
