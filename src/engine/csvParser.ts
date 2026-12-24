export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

/**
 * Parses RFC-4180 CSV text into trimmed, deduplicated headers and row records.
 * Handles UTF-8 BOM, CRLF/CR/LF line endings, quoted fields with embedded
 * commas, escaped double quotes (""), and multiline quoted cells.
 */
export function parseCsv(input: string): ParsedCsv {
  const cleaned = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (cleaned.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let i = 0;

  const pushField = () => {
    currentRow.push(fieldWasQuoted ? currentField : currentField.trim());
    currentField = '';
    fieldWasQuoted = false;
  };

  const pushRow = () => {
    pushField();
    rawRows.push(currentRow);
    currentRow = [];
  };

  while (i < cleaned.length) {
    const ch = cleaned[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        // Skip any trailing whitespace/stray text between closing quote and delimiter/EOL.
        while (i < cleaned.length && cleaned[i] !== ',' && cleaned[i] !== '\n' && cleaned[i] !== '\r') {
          i += 1;
        }
        continue;
      }

      if (ch === '\r') {
        currentField += '\n';
        i += cleaned[i + 1] === '\n' ? 2 : 1;
        continue;
      }

      currentField += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && currentField.trim().length === 0) {
      currentField = '';
      inQuotes = true;
      fieldWasQuoted = true;
      i += 1;
      continue;
    }

    if (ch === ',') {
      pushField();
      i += 1;
      continue;
    }

    if (ch === '\r') {
      pushRow();
      i += cleaned[i + 1] === '\n' ? 2 : 1;
      continue;
    }

    if (ch === '\n') {
      pushRow();
      i += 1;
      continue;
    }

    currentField += ch;
    i += 1;
  }

  // Flush final field/row if there is buffered content or a trailing comma.
  if (inQuotes || fieldWasQuoted || currentField.length > 0 || currentRow.length > 0) {
    pushRow();
  }

  // Remove trailing completely empty rows.
  while (rawRows.length > 0 && rawRows[rawRows.length - 1].every((cell) => cell.trim() === '')) {
    rawRows.pop();
  }

  if (rawRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = normalizeHeaders(rawRows[0]);
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < rawRows.length; r += 1) {
    const rawRow = rawRows[r];
    if (rawRow.every((cell) => cell.trim() === '')) {
      continue;
    }

    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      record[headers[c]] = c < rawRow.length ? rawRow[c] : '';
    }
    rows.push(record);
  }

  return { headers, rows };
}

function normalizeHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();

  return rawHeaders.map((raw, index) => {
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    const base = trimmed.length > 0 ? trimmed : `Column ${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);

    if (count === 0) {
      return base;
    }

    let suffix = count + 1;
    let candidate = `${base} (${suffix})`;
    while (seen.has(candidate)) {
      suffix += 1;
      candidate = `${base} (${suffix})`;
    }
    seen.set(candidate, 1);
    return candidate;
  });
}
