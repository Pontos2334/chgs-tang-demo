// Local drafts complement server data and survive accidental navigation.
const memory = new Map();
const versions = new Map();
let nextVersion = 0;
const PREFIX = 'chgs:draft:v1:';
export function loadDraft(key) {
  // The last edit may only exist in memory when persistent storage is full.
  if (memory.has(key)) return memory.get(key);
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw) return JSON.parse(raw).data;
  } catch { /* private browsing or unavailable storage */ }
  return memory.get(key) ?? null;
}
export function saveDraft(key, data) {
  memory.set(key, data);
  versions.set(key, ++nextVersion);
  try { localStorage.setItem(PREFIX + key, JSON.stringify({ data, updatedAt: Date.now() })); return true; }
  catch { return false; }
}
export function clearDraft(key) {
  // Keep a session tombstone even if deleting persistent storage is denied.
  memory.set(key, null);
  versions.set(key, ++nextVersion);
  try { localStorage.removeItem(PREFIX + key); } catch { /* optional storage */ }
}

export function getDraftVersion(key) { return versions.get(key) ?? 0; }

// A response from an older form must not remove edits made while it was saving.
export function clearDraftIfUnchanged(key, submittedVersion) {
  if (getDraftVersion(key) !== submittedVersion) return false;
  clearDraft(key);
  return true;
}
