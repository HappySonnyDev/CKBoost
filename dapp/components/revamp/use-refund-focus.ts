import { useEffect, useRef } from "react";

// Preparing the review disables the opener before the dialog can capture it.
// On signing, the opener is replaced by the receipt, then by the result.
export function useRefundFocus(busy: boolean, open: boolean, submitted: boolean, confirmed: boolean) {
  const reclaimButton = useRef<HTMLButtonElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const successMessage = useRef<HTMLParagraphElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (busy || !restoreFocus.current) return;
    restoreFocus.current = false;
    const target = confirmed ? successMessage.current : submitted ? checkButton.current : reclaimButton.current;
    // The review or progress panel can take focus while a request disables
    // the active control. Respect any other selection made in the meantime.
    if (target && (document.activeElement === document.body || document.activeElement === target.closest('[role="dialog"], [data-signing-progress]'))) {
      // The inline receipt can push its button below a phone's viewport.
      target.focus();
    }
  }, [busy, open, submitted, confirmed]);
  return { reclaimButton, checkButton, successMessage, restoreFocus };
}
