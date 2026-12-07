import { useEffect, useId, useRef, type ReactNode } from 'react'

interface InvestigationDialogProps {
  title: string
  children: ReactNode
  onClose: () => void
  /** Close on a click on the backdrop. Off for forms, so a stray click does not lose typing. */
  closeOnOutsideClick?: boolean
}

function isOutside(dialog: HTMLDialogElement, event: { clientX: number; clientY: number }) {
  const box = dialog.getBoundingClientRect()
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  )
}

export function InvestigationDialog({
  title,
  children,
  onClose,
  closeOnOutsideClick = true,
}: InvestigationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // Where the press started: selecting text inside and releasing outside is not an outside click.
  const pressedOutside = useRef(false)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const trigger = document.activeElement
    dialog.showModal()
    closeRef.current?.focus()

    return () => {
      dialog.close()
      if (
        (trigger instanceof HTMLElement || trigger instanceof SVGElement) &&
        trigger.isConnected
      ) {
        trigger.focus()
      }
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="casefile-dialog investigation-detail"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onPointerDown={(event) => {
        // A click on the backdrop targets the dialog itself, outside its box.
        pressedOutside.current =
          event.target === event.currentTarget && isOutside(event.currentTarget, event)
      }}
      onClick={(event) => {
        const outside =
          event.target === event.currentTarget && isOutside(event.currentTarget, event)
        if (closeOnOutsideClick && outside && pressedOutside.current) onClose()
        pressedOutside.current = false
      }}
    >
      <header className="casefile-header">
        <h2 id={titleId} className="casefile-title">
          {title}
        </h2>
        <button
          ref={closeRef}
          type="button"
          className="btn-text-action casefile-close investigation-detail-close"
          onClick={onClose}
          aria-label="Close details"
          title="Close"
        >
          ×
        </button>
      </header>
      <div className="casefile-body investigation-detail-body">{children}</div>
    </dialog>
  )
}
