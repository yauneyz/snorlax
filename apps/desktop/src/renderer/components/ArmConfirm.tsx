/** Escape, Close, the backdrop and the initially focused Cancel button all decline. */
import { answerArming, useArmConfirm } from '../lib/armConfirm.js';
import { useFocusStore } from '../store/useFocusStore.js';
import { Button, Modal } from './ui/index.js';

export function ArmConfirm() {
  const pending = useArmConfirm((s) => s.pending);
  const emergencyEnabled = useFocusStore((s) => s.engine.emergencyEnabled);
  const keyPresent = useFocusStore((s) => s.keyPresent);
  if (!pending) return null;
  const decline = () => answerArming(false);
  const { internetWarning, items } = pending;
  const title = internetWarning ? 'Block the entire internet?' : keyPresent ? 'Confirm change' : 'Your key isn’t inserted';
  return (
    <Modal title={title} onClose={decline} width={440}>
      {internetWarning ? (
        <p className="text-body leading-relaxed text-slate-100">
          {internetWarning} While this mode is on, websites won’t load and connected apps may lose access.
        </p>
      ) : (
        <>
          <p className="text-body leading-relaxed text-slate-300">This change:</p>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-body text-slate-100">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      )}
      {!keyPresent && items.length > 0 && (
        <p className="mt-3 text-body leading-relaxed text-slate-300">
          {emergencyEnabled
            ? 'Without your key you won’t be able to undo it — only an emergency unlock gets you out.'
            : 'Without your key you won’t be able to undo it. Emergency unlocks are turned off, so nothing else gets you out.'}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button autoFocus onClick={decline}>
          Cancel
        </Button>
        <Button variant="ghost" onClick={() => answerArming(true)}>
          {internetWarning ? 'Block the internet' : 'Do it anyway'}
        </Button>
      </div>
    </Modal>
  );
}
