// "Saved — Undo": the toast for saves that happen at once (new records and
// deliberate edits, the app-wide save rule). Generic: the caller supplies the
// message and an undo function, which returns whether it could undo.

import { toast } from './toast.js';

/** Show `message` with an Undo button (8 s); Undo calls undo() and says whether it worked. */
export function toastWithUndo(message, undo) {
  toast(message, {
    action: {
      label: 'Undo',
      onClick: () => {
        if (undo()) toast('Undone');
        else toast("Couldn't undo — it was changed since", { type: 'error' });
      },
    },
  });
}
