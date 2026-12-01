import { useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button, Modal } from "./ui";
import { Icon } from "./icons";
import { useHideRecurring } from "../hooks/useHiddenRecurring";

/** Trash button that removes a merchant from recurring/upcoming detection,
 *  after a confirm. Transactions themselves are untouched. */
export function HideRecurringButton({
  name,
  normalizedName,
  label,
}: {
  name: string;
  normalizedName: string;
  /** Render as a labelled button instead of a bare trash icon. */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const hide = useHideRecurring();

  const openConfirm = (e: MouseEvent) => {
    // Rows are often clickable; don't trigger their handler.
    e.stopPropagation();
    hide.reset();
    setOpen(true);
  };

  return (
    <>
      {label ? (
        <Button size="sm" icon="trash" onClick={openConfirm} style={{ alignSelf: "flex-start" }}>
          {label}
        </Button>
      ) : (
        <button
          type="button"
          aria-label={`Remove ${name} from recurring`}
          title="Remove from recurring"
          onClick={openConfirm}
          style={{
            width: 32,
            height: 32,
            flexShrink: 0,
            borderRadius: 9,
            border: "none",
            background: "transparent",
            color: "var(--faint)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <Icon name="trash" size={16} />
        </button>
      )}
      {open &&
        createPortal(
          // Portal out of the row; stop React bubbling to row click handlers.
          <div onClick={(e) => e.stopPropagation()}>
            <Modal
              title="Remove from recurring?"
              width={420}
              onClose={() => setOpen(false)}
              footer={
                <>
                  <Button onClick={() => setOpen(false)}>Cancel</Button>
                  <Button
                    variant="danger"
                    icon="trash"
                    disabled={hide.isPending}
                    onClick={() => hide.mutate({ normalizedName, name }, { onSuccess: () => setOpen(false) })}
                  >
                    {hide.isPending ? "Removing…" : "Remove"}
                  </Button>
                </>
              }
            >
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
                <strong>{name}</strong> will stop showing in upcoming payments, recurring and subscriptions, and the AI
                Advisor won't count it as a recurring cost.
              </p>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Your transactions aren't deleted. You can restore it any time in Settings → Sync.
              </p>
              {hide.isError && (
                <p style={{ margin: 0, fontSize: 13, color: "var(--neg)" }}>Couldn't remove it. Try again.</p>
              )}
            </Modal>
          </div>,
          document.body,
        )}
    </>
  );
}
