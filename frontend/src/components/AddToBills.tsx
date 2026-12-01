import { useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button, Field, Modal, Switch, TextInput } from "./ui";
import { Icon } from "./icons";
import { useBills, useCreateBill } from "../hooks/useBills";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Add to bills" button + dialog, prefilled from a transaction or subscription.
 *  Shows "In Bills" when a bill with the same name already exists. */
export function AddToBillsButton({
  name,
  amount,
  onCategorizeAsBill,
  full,
  iconOnly,
}: {
  name: string;
  amount: number;
  /** When given, the dialog offers to also file this merchant under Bills. */
  onCategorizeAsBill?: () => void;
  full?: boolean;
  /** Compact icon button for dense list rows. */
  iconOnly?: boolean;
}) {
  const bills = useBills();
  const create = useCreateBill();
  const [open, setOpen] = useState(false);
  const [billName, setBillName] = useState(name);
  const [billAmount, setBillAmount] = useState(amount.toFixed(2));
  const [categorize, setCategorize] = useState(true);

  const existing = (bills.data ?? []).find((b) => sameName(b.name, name));
  const duplicate = (bills.data ?? []).some((b) => sameName(b.name, billName));

  const openDialog = (e: MouseEvent) => {
    e.stopPropagation(); // rows/panels are often clickable
    setBillName(name);
    setBillAmount(amount.toFixed(2));
    setCategorize(true);
    create.reset();
    setOpen(true);
  };

  const submit = () => {
    const parsed = parseFloat(billAmount.replace(/[$,]/g, ""));
    create.mutate(
      { name: billName.trim(), amount: Number.isFinite(parsed) ? Math.abs(parsed) : null },
      {
        onSuccess: () => {
          if (onCategorizeAsBill && categorize) onCategorizeAsBill();
          setOpen(false);
        },
      },
    );
  };

  const iconButton = (inBills: boolean) => (
    <button
      type="button"
      aria-label={inBills ? `${name} is in Bills` : `Add ${name} to bills`}
      title={inBills ? "In Bills" : "Add to bills"}
      onClick={inBills ? (e) => e.stopPropagation() : openDialog}
      style={{
        width: 32,
        height: 32,
        flexShrink: 0,
        borderRadius: 9,
        border: "none",
        background: "transparent",
        color: inBills ? "var(--pos)" : "var(--faint)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: inBills ? "default" : "pointer",
      }}
    >
      <Icon name={inBills ? "check" : "bill"} size={16} />
    </button>
  );

  if (existing) {
    if (iconOnly) return iconButton(true);
    return (
      <Button size="sm" icon="check" disabled full={full} style={{ alignSelf: "flex-start", opacity: 0.7 }}>
        In Bills
      </Button>
    );
  }

  return (
    <>
      {iconOnly ? (
        iconButton(false)
      ) : (
        <Button size="sm" icon="bill" onClick={openDialog} full={full} style={{ alignSelf: "flex-start" }}>
          Add to bills
        </Button>
      )}
      {open &&
        createPortal(
          // Portal out of the row; stop React bubbling to row click handlers.
          <div onClick={(e) => e.stopPropagation()}>
            <Modal
              title="Add to bills"
              width={420}
              onClose={() => setOpen(false)}
              footer={
                <>
                  <Button onClick={() => setOpen(false)}>Cancel</Button>
                  <Button
                    variant="primary"
                    icon="plus"
                    onClick={submit}
                    disabled={create.isPending || !billName.trim() || duplicate}
                  >
                    {create.isPending ? "Adding…" : "Add bill"}
                  </Button>
                </>
              }
            >
              <Field label="Name" hint={duplicate ? "You already have a bill with this name." : undefined}>
                <TextInput value={billName} onChange={(e) => setBillName(e.target.value)} autoFocus />
              </Field>
              <Field label="Amount">
                <TextInput
                  inputMode="decimal"
                  value={billAmount}
                  onChange={(e) => setBillAmount(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                />
              </Field>
              {onCategorizeAsBill && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontSize: 14, fontWeight: 500 }}>Also categorize as Bills</span>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>Future charges from this merchant too</span>
                  </span>
                  <Switch checked={categorize} onChange={setCategorize} label="Also categorize as Bills" />
                </div>
              )}
              {create.isError && (
                <span style={{ fontSize: 13, color: "var(--neg)" }}>Couldn't add the bill. Try again.</span>
              )}
            </Modal>
          </div>,
          document.body,
        )}
    </>
  );
}
