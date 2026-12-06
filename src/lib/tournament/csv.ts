// Shared CSV helpers for the export routes.
// Mirrors the original repo's formula-injection protection: cells beginning
// with = + - @ (or tab / carriage return — the full OWASP trigger list) are
// prefixed with ' so spreadsheets treat them as text.

/** Neutralize spreadsheet formula injection. */
export function csvCell(value: string | number): string {
  const s = String(value);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** Quote-aware CSV row builder: numbers bare, strings quoted + escaped. */
export function csvRow(cells: Array<string | number>): string {
  return cells
    .map((c) => (typeof c === "number" ? String(c) : `"${csvCell(c).replace(/"/g, '""')}"`))
    .join(",");
}
