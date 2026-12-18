import { ServiceId } from '../constants/eventConfig';
import { formatSheetRange, RegistrationRecord } from './registrationValidation';

export interface CheckInTabColumns {
  checklistColIdx: number;
  nameColIdx: number;
  seatColIdx: number;
  companionsColIdx: number;
  isFormulaPopulated: boolean;
}

export interface PlannedSheetValueUpdate {
  range: string;
  values: (string | number | boolean)[][];
}

export interface CheckInTabSyncPlan {
  updates: PlannedSheetValueUpdate[];
  updatedExistingCount: number;
  insertedNewCount: number;
  alreadySyncedCount: number;
  needsFormResponseAppend: RegistrationRecord[];
}

export function defaultCheckInTabTitle(serviceId: ServiceId): string {
  return serviceId === 'pagi' ? 'Check-In Pagi' : 'Check-In Sore';
}

export function resolveCheckInTabTitle(
  sheetTitles: string[],
  serviceId: ServiceId
): string | null {
  const candidates = sheetTitles.length > 1 ? sheetTitles.slice(1) : sheetTitles;
  const preferredExact = serviceId === 'pagi' ? 'check-in pagi' : 'check-in sore';
  const shortExact = serviceId;

  for (const title of candidates) {
    if (title.trim().toLowerCase() === preferredExact) {
      return title;
    }
  }
  for (const title of candidates) {
    if (title.trim().toLowerCase() === shortExact) {
      return title;
    }
  }
  for (const title of candidates) {
    const lower = title.trim().toLowerCase();
    if (serviceId === 'pagi' && lower.includes('pagi')) {
      return title;
    }
    if (serviceId === 'sore' && lower.includes('sore')) {
      return title;
    }
  }
  return null;
}

export function formatCheckInCompanionsCell(companions: string[]): string {
  const cleaned = companions.map((c) => c.trim()).filter((c) => c.length > 0);
  if (cleaned.length === 0) {
    return '• -';
  }
  return cleaned.map((name) => `• ${name}`).join('\n');
}

function normalizeNameForMatch(name: string): string {
  return String(name ?? '')
    .replace(/^'+/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeCompanionSetForMatch(rawCell: string): string {
  return String(rawCell ?? '')
    .replace(/[•\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseCheckboxBoolean(rawValue: unknown): boolean {
  if (typeof rawValue === 'boolean') return rawValue;
  const s = String(rawValue ?? '').trim().toLowerCase();
  return s === 'true' || s === 'ya' || s === 'yes' || s === 'hadir' || s === 'sudah hadir' || s === '1';
}

export function detectCheckInTabColumns(
  headerRow: string[],
  sampleFormulaRow: string[] = []
): CheckInTabColumns {
  const lower = headerRow.map((h) => String(h ?? '').trim().toLowerCase());

  const findIdx = (patterns: string[], fallback: number): number => {
    const idx = lower.findIndex((h) => patterns.some((p) => h.includes(p)));
    return idx >= 0 ? idx : fallback;
  };

  const checklistColIdx = findIdx(['checklist', 'check-in', 'hadir', 'status'], 0);
  const nameColIdx = findIdx(['nama lengkap', 'nama pendaftar', 'nama'], 1);
  const seatColIdx = findIdx(['jumlah kursi', 'kursi', 'jumlah'], 2);
  const companionsColIdx = findIdx(['nama rombongan', 'anggota rombongan', 'rombongan', 'pendamping'], 3);

  const nameFormulaCell = String(sampleFormulaRow[nameColIdx] ?? '').trim();
  const seatFormulaCell = String(sampleFormulaRow[seatColIdx] ?? '').trim();
  const isFormulaPopulated = nameFormulaCell.startsWith('=') || seatFormulaCell.startsWith('=');

  return {
    checklistColIdx,
    nameColIdx,
    seatColIdx,
    companionsColIdx,
    isFormulaPopulated,
  };
}

export function findMatchingRowInCheckInTab(
  record: RegistrationRecord,
  displayRows: string[][],
  cols: CheckInTabColumns,
  claimedRowNumbers?: Set<number>
): { rowNumber: number; currentChecked: boolean } | null {
  const targetName = normalizeNameForMatch(record.fullName);
  if (!targetName) return null;

  const targetCompanions = normalizeCompanionSetForMatch(record.companions.join(' '));
  let bestMatch: { rowNumber: number; currentChecked: boolean; score: number } | null = null;

  for (let i = 1; i < displayRows.length; i += 1) {
    const row = displayRows[i];
    if (!row) continue;

    const rowName = normalizeNameForMatch(row[cols.nameColIdx] ?? '');
    if (!rowName || rowName !== targetName) continue;

    const rowNumber = i + 1;
    const currentChecked = parseCheckboxBoolean(row[cols.checklistColIdx]);
    const rowSeats = Number.parseInt(String(row[cols.seatColIdx] ?? ''), 10);
    const rowComp = normalizeCompanionSetForMatch(row[cols.companionsColIdx] ?? '');

    let score = 10;
    if (!claimedRowNumbers?.has(rowNumber)) score += 100;
    if (Number.isFinite(rowSeats) && rowSeats === record.seatCount) score += 20;
    if (targetCompanions && rowComp && (rowComp.includes(targetCompanions) || targetCompanions.includes(rowComp))) {
      score += 15;
    }
    if (currentChecked !== record.checkedIn) score += 5;

    if (!bestMatch || score > bestMatch.score) {
      bestMatch = { rowNumber, currentChecked, score };
    }
  }

  return bestMatch
    ? { rowNumber: bestMatch.rowNumber, currentChecked: bestMatch.currentChecked }
    : null;
}

export function findNextWritableCheckInRowNumber(
  displayRows: string[][],
  nameColIdx: number,
  reservedRows: Set<number>
): number {
  for (let i = 1; i < displayRows.length; i += 1) {
    const rowNumber = i + 1;
    if (reservedRows.has(rowNumber)) continue;
    const cellName = String(displayRows[i]?.[nameColIdx] ?? '').trim();
    if (cellName === '') {
      return rowNumber;
    }
  }

  let candidate = Math.max(2, displayRows.length + 1);
  while (reservedRows.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

function columnIdxToA1(idx: number): string {
  let n = Math.max(0, Math.floor(idx));
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function planCheckInTabUpdates(params: {
  tabTitle: string;
  records: RegistrationRecord[];
  displayRows: string[][];
  formulaRow2?: string[];
}): CheckInTabSyncPlan {
  const { tabTitle, records, displayRows, formulaRow2 = [] } = params;
  const headerRow =
    displayRows[0] && displayRows[0].length > 0
      ? displayRows[0]
      : ['Checklist', 'Nama Lengkap', 'Jumlah Kursi', 'Nama Rombongan'];
  const cols = detectCheckInTabColumns(headerRow, formulaRow2);

  const updates: PlannedSheetValueUpdate[] = [];
  const claimedExistingRows = new Set<number>();
  const reservedInsertRows = new Set<number>();
  const needsFormResponseAppend: RegistrationRecord[] = [];

  let updatedExistingCount = 0;
  let insertedNewCount = 0;
  let alreadySyncedCount = 0;

  for (const rec of records) {
    const match = findMatchingRowInCheckInTab(rec, displayRows, cols, claimedExistingRows);
    if (match) {
      claimedExistingRows.add(match.rowNumber);
      if (match.currentChecked === rec.checkedIn) {
        alreadySyncedCount += 1;
        continue;
      }

      const checkColLetter = columnIdxToA1(cols.checklistColIdx);
      updates.push({
        range: formatSheetRange(tabTitle, `${checkColLetter}${match.rowNumber}`),
        values: [[rec.checkedIn]],
      });
      updatedExistingCount += 1;
      continue;
    }

    if (cols.isFormulaPopulated) {
      needsFormResponseAppend.push(rec);
      continue;
    }

    const targetRow = findNextWritableCheckInRowNumber(
      displayRows,
      cols.nameColIdx,
      reservedInsertRows
    );
    reservedInsertRows.add(targetRow);

    const maxWriteCol = Math.max(
      cols.checklistColIdx,
      cols.nameColIdx,
      cols.seatColIdx,
      cols.companionsColIdx
    );
    const rowValues: (string | number | boolean)[] = Array(maxWriteCol + 1).fill('');
    rowValues[cols.checklistColIdx] = rec.checkedIn;
    rowValues[cols.nameColIdx] = rec.fullName;
    rowValues[cols.seatColIdx] = rec.seatCount;
    rowValues[cols.companionsColIdx] = formatCheckInCompanionsCell(rec.companions);

    const endColLetter = columnIdxToA1(maxWriteCol);
    updates.push({
      range: formatSheetRange(tabTitle, `A${targetRow}:${endColLetter}${targetRow}`),
      values: [rowValues],
    });
    insertedNewCount += 1;
  }

  return {
    updates,
    updatedExistingCount,
    insertedNewCount,
    alreadySyncedCount,
    needsFormResponseAppend,
  };
}
