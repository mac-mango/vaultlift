export type DiffLineType = 'equal' | 'add' | 'del';

export interface DiffLine {
  type: DiffLineType;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffRow {
  left: { lineNumber: number | null; text: string; type: 'equal' | 'del' | 'empty' };
  right: { lineNumber: number | null; text: string; type: 'equal' | 'add' | 'empty' };
}

export interface DiffResult {
  lines: DiffLine[];
  rows: DiffRow[];
  additions: number;
  deletions: number;
  truncatedFallback: boolean;
}

const MAX_LCS_CELLS = 360_000;
const MAX_LCS_LINES = 1200;

function splitLines(input: string): string[] {
  if (!input) return [];
  return input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

function buildRows(lines: DiffLine[]): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === 'equal') {
      rows.push({
        left: { lineNumber: cur.oldLine, text: cur.text, type: 'equal' },
        right: { lineNumber: cur.newLine, text: cur.text, type: 'equal' },
      });
      i += 1;
      continue;
    }

    // Collect contiguous deletions and additions to pair them neatly side-by-side.
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i]);
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let j = 0; j < maxLen; j += 1) {
      const d = dels[j];
      const a = adds[j];
      rows.push({
        left: d
          ? { lineNumber: d.oldLine, text: d.text, type: 'del' }
          : { lineNumber: null, text: '', type: 'empty' },
        right: a
          ? { lineNumber: a.newLine, text: a.text, type: 'add' }
          : { lineNumber: null, text: '', type: 'empty' },
      });
    }
  }
  return rows;
}

function computeLcsRange(
  oldLines: string[],
  newLines: string[],
  oldOffset: number,
  newOffset: number
): DiffLine[] {
  const m = oldLines.length;
  const n = newLines.length;
  const width = n + 1;
  const dp = new Int32Array((m + 1) * width);

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * width;
    const nextRow = (i + 1) * width;
    const oldVal = oldLines[i];
    for (let j = n - 1; j >= 0; j -= 1) {
      if (oldVal === newLines[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      out.push({
        type: 'equal',
        oldLine: oldOffset + i + 1,
        newLine: newOffset + j + 1,
        text: oldLines[i],
      });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      out.push({
        type: 'del',
        oldLine: oldOffset + i + 1,
        newLine: null,
        text: oldLines[i],
      });
      i += 1;
    } else {
      out.push({
        type: 'add',
        oldLine: null,
        newLine: newOffset + j + 1,
        text: newLines[j],
      });
      j += 1;
    }
  }

  while (i < m) {
    out.push({
      type: 'del',
      oldLine: oldOffset + i + 1,
      newLine: null,
      text: oldLines[i],
    });
    i += 1;
  }

  while (j < n) {
    out.push({
      type: 'add',
      oldLine: null,
      newLine: newOffset + j + 1,
      text: newLines[j],
    });
    j += 1;
  }

  return out;
}

/**
 * Pure TypeScript LCS line diff with common prefix/suffix trimming and
 * graceful fallback for very large files so the browser remains responsive.
 */
export function computeLineDiff(before: string, after: string): DiffResult {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);

  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start += 1;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const prefix: DiffLine[] = [];
  for (let i = 0; i < start; i += 1) {
    prefix.push({ type: 'equal', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }

  const oldMid = oldLines.slice(start, oldEnd + 1);
  const newMid = newLines.slice(start, newEnd + 1);

  let mid: DiffLine[] = [];
  let truncatedFallback = false;

  if (oldMid.length === 0 && newMid.length === 0) {
    mid = [];
  } else if (
    oldMid.length > MAX_LCS_LINES ||
    newMid.length > MAX_LCS_LINES ||
    oldMid.length * newMid.length > MAX_LCS_CELLS
  ) {
    // Fast anchor-based fallback for oversized documents: mark changed middle cleanly.
    truncatedFallback = true;
    const cap = 400;
    const cappedOld = oldMid.slice(0, cap);
    const cappedNew = newMid.slice(0, cap);
    for (let i = 0; i < cappedOld.length; i += 1) {
      mid.push({ type: 'del', oldLine: start + i + 1, newLine: null, text: cappedOld[i] });
    }
    if (oldMid.length > cap) {
      mid.push({
        type: 'del',
        oldLine: start + cap + 1,
        newLine: null,
        text: `… (${oldMid.length - cap} more removed lines omitted in diff preview)`,
      });
    }
    for (let j = 0; j < cappedNew.length; j += 1) {
      mid.push({ type: 'add', oldLine: null, newLine: start + j + 1, text: cappedNew[j] });
    }
    if (newMid.length > cap) {
      mid.push({
        type: 'add',
        oldLine: null,
        newLine: start + cap + 1,
        text: `… (${newMid.length - cap} more added lines omitted in diff preview)`,
      });
    }
  } else {
    mid = computeLcsRange(oldMid, newMid, start, start);
  }

  const suffix: DiffLine[] = [];
  const suffixLen = oldLines.length - 1 - oldEnd;
  for (let i = 0; i < suffixLen; i += 1) {
    suffix.push({
      type: 'equal',
      oldLine: oldEnd + 2 + i,
      newLine: newEnd + 2 + i,
      text: oldLines[oldEnd + 1 + i],
    });
  }

  const lines = [...prefix, ...mid, ...suffix];
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.type === 'add') additions += 1;
    if (line.type === 'del') deletions += 1;
  }

  return {
    lines,
    rows: buildRows(lines),
    additions,
    deletions,
    truncatedFallback,
  };
}
