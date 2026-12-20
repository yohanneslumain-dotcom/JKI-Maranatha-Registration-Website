import { formatTimestampForGoogleSheet, isSyntheticSheetEmail } from './googleSheetAppend';
import { detectCheckInTabColumns, formatCheckInCompanionsCell } from './googleSheetCheckIn';
import {
  detectSheetColumns,
  parseSheetSeatCount,
  parseSheetServiceId,
  sanitizeSheetPhone,
} from './googleSheetImport';
import { normalizePersonName, normalizePhoneKey } from './nameRegistry';
import { hasRealEmail, hasRealPhone, RegistrationRecord } from './registrationValidation';

export interface DuplicateCandidateItem {
  record: RegistrationRecord;
  recommendedAction: 'keep' | 'delete';
  matchRole: 'primary' | 'companion';
  reason: string;
}

export interface ExactDuplicateCluster {
  id: string;
  displayName: string;
  kind: 'exact_primary' | 'exact_cross_role';
  defaultSelectExtraForDeletion: boolean;
  items: DuplicateCandidateItem[];
}

function compareKeepPriority(a: RegistrationRecord, b: RegistrationRecord): number {
  if (a.checkedIn !== b.checkedIn) {
    return a.checkedIn ? -1 : 1;
  }
  const aRealEmail = hasRealEmail(a.email) ? 0 : 1;
  const bRealEmail = hasRealEmail(b.email) ? 0 : 1;
  if (aRealEmail !== bRealEmail) {
    return aRealEmail - bRealEmail;
  }
  const aRealPhone = hasRealPhone(a.phone) ? 0 : 1;
  const bRealPhone = hasRealPhone(b.phone) ? 0 : 1;
  if (aRealPhone !== bRealPhone) {
    return aRealPhone - bRealPhone;
  }
  return a.createdAtMs - b.createdAtMs;
}

export function findExactDuplicateClusters(
  records: RegistrationRecord[]
): ExactDuplicateCluster[] {
  const clusters: ExactDuplicateCluster[] = [];

  // Only flag 100% exact primary registrant name duplicates within the SAME service
  const byServiceAndPrimaryName = new Map<string, RegistrationRecord[]>();
  for (const rec of records) {
    const key = normalizePersonName(rec.fullName);
    if (key.length < 2) continue;
    const scopedKey = `${rec.serviceId}:${key}`;
    const list = byServiceAndPrimaryName.get(scopedKey) ?? [];
    list.push(rec);
    byServiceAndPrimaryName.set(scopedKey, list);
  }

  for (const [scopedKey, group] of byServiceAndPrimaryName.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort(compareKeepPriority);
    const sessionLabel = sorted[0].serviceId === 'pagi' ? 'Sesi Pagi' : 'Sesi Sore';

    clusters.push({
      id: `primary:${scopedKey}`,
      displayName: sorted[0].fullName,
      kind: 'exact_primary',
      defaultSelectExtraForDeletion: true,
      items: sorted.map((rec, idx) => ({
        record: rec,
        recommendedAction: idx === 0 ? 'keep' : 'delete',
        matchRole: 'primary',
        reason:
          idx === 0
            ? `Data utama dipertahankan (${sessionLabel})`
            : `Nama pendaftar 100% sama di ${sessionLabel}`,
      })),
    });
  }

  return clusters;
}

export function getDefaultSelectedDuplicateHashes(
  clusters: ExactDuplicateCluster[]
): string[] {
  const selected = new Set<string>();
  for (const cluster of clusters) {
    if (!cluster.defaultSelectExtraForDeletion) continue;
    for (const item of cluster.items) {
      if (item.recommendedAction === 'delete') {
        selected.add(item.record.emailHash);
      }
    }
  }
  return Array.from(selected);
}

export interface SheetDeleteMatchResult {
  matchedRowNumbersDesc: number[];
  unmatchedEmailHashes: string[];
}

export function findMatchingSheetRowNumbersForDeletion(
  recordsToDelete: RegistrationRecord[],
  sheetRows: string[][]
): SheetDeleteMatchResult {
  if (sheetRows.length < 2 || recordsToDelete.length === 0) {
    return {
      matchedRowNumbersDesc: [],
      unmatchedEmailHashes: recordsToDelete.map((r) => r.emailHash),
    };
  }

  const cols = detectSheetColumns(sheetRows[0]);
  const claimedRows = new Set<number>();
  const matchedRows: number[] = [];
  const unmatchedEmailHashes: string[] = [];

  for (const rec of recordsToDelete) {
    const targetName = normalizePersonName(rec.fullName);
    const targetPhone = hasRealPhone(rec.phone) ? normalizePhoneKey(rec.phone) : '';
    const targetEmail =
      hasRealEmail(rec.email) && !isSyntheticSheetEmail(rec.email)
        ? rec.email.trim().toLowerCase()
        : '';
    const targetTimestamp = formatTimestampForGoogleSheet(rec.createdAtMs);
    const targetCompJoined = rec.companions.join(' ').trim().toLowerCase();

    let bestRow: { rowNumber: number; score: number } | null = null;

    for (let i = 1; i < sheetRows.length; i += 1) {
      const rowNumber = i + 1;
      if (claimedRows.has(rowNumber)) continue;

      const row = sheetRows[i];
      if (!row || !row.some((cell) => String(cell ?? '').trim() !== '')) continue;

      const rowName = normalizePersonName(String(row[cols.fullNameIdx] ?? '').replace(/^'+/, ''));
      if (!rowName || rowName !== targetName) continue;

      let score = 100;

      const rowService = parseSheetServiceId(String(row[cols.serviceIdx] ?? ''));
      if (rowService && rowService === rec.serviceId) score += 50;
      else if (rowService && rowService !== rec.serviceId) continue;

      const rowSeats = parseSheetSeatCount(String(row[cols.seatCountIdx] ?? '1'));
      if (rowSeats === rec.seatCount) score += 20;

      const rowEmail = String(row[cols.emailIdx] ?? '').replace(/^'+/, '').trim().toLowerCase();
      if (targetEmail && rowEmail === targetEmail) score += 40;
      else if (!targetEmail && !rowEmail) score += 10;

      const rawRowPhone = String(row[cols.phoneIdx] ?? '').replace(/^'+/, '').trim();
      const rowPhoneNorm = normalizePhoneKey(sanitizeSheetPhone(rawRowPhone));
      if (targetPhone && rowPhoneNorm === targetPhone) {
        score += 30;
        if (rawRowPhone && rec.phone.trim() === rawRowPhone) score += 5;
      }

      const rowTimestamp = String(row[cols.timestampIdx] ?? '').trim();
      if (rowTimestamp && rowTimestamp === targetTimestamp) score += 25;

      const rowComp = String(row[cols.companionsIdx] ?? '').trim().toLowerCase();
      if (targetCompJoined && rowComp && (rowComp.includes(targetCompJoined) || targetCompJoined.includes(rowComp))) {
        score += 10;
      }

      if (!bestRow || score > bestRow.score) {
        bestRow = { rowNumber, score };
      }
    }

    if (bestRow) {
      claimedRows.add(bestRow.rowNumber);
      matchedRows.push(bestRow.rowNumber);
    } else {
      unmatchedEmailHashes.push(rec.emailHash);
    }
  }

  matchedRows.sort((a, b) => b - a);
  return {
    matchedRowNumbersDesc: matchedRows,
    unmatchedEmailHashes,
  };
}

export function findMatchingStaticCheckInRowsForDeletion(
  recordsToDelete: RegistrationRecord[],
  displayRows: string[][],
  formulaRow2: string[] = []
): number[] {
  if (displayRows.length < 2 || recordsToDelete.length === 0) return [];
  const cols = detectCheckInTabColumns(displayRows[0], formulaRow2);
  if (cols.isFormulaPopulated) return [];

  const claimedRows = new Set<number>();
  const matchedRows: number[] = [];

  for (const rec of recordsToDelete) {
    const targetName = normalizePersonName(rec.fullName);
    const targetComp = formatCheckInCompanionsCell(rec.companions).toLowerCase();
    let bestRow: { rowNumber: number; score: number } | null = null;

    for (let i = 1; i < displayRows.length; i += 1) {
      const rowNumber = i + 1;
      if (claimedRows.has(rowNumber)) continue;
      const row = displayRows[i];
      if (!row) continue;

      const rowName = normalizePersonName(String(row[cols.nameColIdx] ?? ''));
      if (!rowName || rowName !== targetName) continue;

      let score = 50;
      const rowSeats = Number.parseInt(String(row[cols.seatColIdx] ?? ''), 10);
      if (Number.isFinite(rowSeats) && rowSeats === rec.seatCount) score += 20;

      const rowComp = String(row[cols.companionsColIdx] ?? '').trim().toLowerCase();
      if (rowComp === targetComp) score += 15;

      if (!bestRow || score > bestRow.score) {
        bestRow = { rowNumber, score };
      }
    }

    if (bestRow) {
      claimedRows.add(bestRow.rowNumber);
      matchedRows.push(bestRow.rowNumber);
    }
  }

  return matchedRows.sort((a, b) => b - a);
}
