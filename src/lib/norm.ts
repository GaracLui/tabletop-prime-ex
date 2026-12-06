/**
 * Case- and diacritics-insensitive search normalization — "Ángel" matches
 * "angel", "NUNEZ" matches "Nuñez". Shared by the long-roster pickers
 * (rounds tab) and the venue "find your name" lookups so every search box
 * in the product behaves the way people actually type at an event.
 */
export function normName(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
