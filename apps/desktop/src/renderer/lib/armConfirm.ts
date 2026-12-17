/** Confirm whole-internet blocks with any key state, and other lockouts without a key. */
import { create } from 'zustand';

interface PendingConfirm {
  items: string[];
  internetWarning: string | undefined;
  resolve: (confirmed: boolean) => void;
}

export const useArmConfirm = create<{ pending: PendingConfirm | null }>(() => ({ pending: null }));

export function confirmArming(items: string[], internetWarning?: string): Promise<boolean> {
  return new Promise((resolve) => {
    // A second request replaces (and declines) one still on screen.
    useArmConfirm.getState().pending?.resolve(false);
    useArmConfirm.setState({ pending: { items, internetWarning, resolve } });
  });
}

export function answerArming(confirmed: boolean): void {
  const pending = useArmConfirm.getState().pending;
  if (!pending) return;
  useArmConfirm.setState({ pending: null });
  pending.resolve(confirmed);
}
