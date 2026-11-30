// Unsaved form values kept after Back closed a form (R25). In memory only:
// drafts are never written to storage, so they vanish on reload, which is
// deliberate for children's and parents' details.
// Keys name the form and record, e.g. 'player:new', 'booking:<id>'.

const drafts = new Map();

export function getDraft(key) {
  return key ? (drafts.get(key) ?? null) : null;
}

export function setDraft(key, values) {
  if (key) drafts.set(key, values);
}

export function clearDraft(key) {
  if (key) drafts.delete(key);
}
