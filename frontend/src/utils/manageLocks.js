// Settings > Manage: the values the server always refuses to rename or remove. GET
// /api/dropdownOption sends them as `locked: { departments, positions }`; their rows show
// a lock in place of the pencil and bin. The server still refuses them either way.

export const LOCK_TITLE = "Can't be renamed or removed.";

// Ignores capitals and outer spaces, like the server's normalize
// (backend/utils/logisticsAccess.js)
const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

// True when `value` is in `locked[kind]` ("departments" or "positions"). False when the
// reply had no `locked`, or no list for that kind: the icons show as before.
export const isLocked = (locked, kind, value) => {
  const list = locked?.[kind];
  if (!Array.isArray(list)) return false;
  const key = normalize(value);
  return list.some((lockedValue) => normalize(lockedValue) === key);
};
