import { formatTimestampForGoogleSheet, isSyntheticSheetEmail } from './googleSheetAppend';
import { detectCheckInTabColumns, formatCheckInCompanionsCell } from './googleSheetCheckIn';
import {
  detectSheetColumns,
  parseSheetSeatCount,
  parseSheetServiceId,
  sanitizeSheetPhone,
} from './googleSheetImport';
import { isPlaceholderCompanionName, normalizePersonName, normalizePhoneKey } from './nameRegistry';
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

function pairKey(hashA: string, hashB: string): string {
  return hashA < hashB ? `${hashA}|${hashB}` : `${hashB}|${hashA}`;
}

export function findExactDuplicateClusters(
  records: RegistrationRecord[]
): ExactDuplicateCluster[] {
  const clusters: ExactDuplicateCluster[] = [];
  const primaryGroupedPairs = new Set<string>();

  // 1. 100% Exact primary registrant name duplicates
  const byPrimaryName = new Map<string, RegistrationRecord[]>();
  for (const rec of records) {
    const key = normalizePersonName(rec.fullName);
    if (key.length < 2) continue;
    const list = byPrimaryName.get(key) ?? [];
    list.push(rec);
    byPrimaryName.set(key, list);
  }

  for (const [normKey, group] of byPrimaryName.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort(compareKeepPriority);

    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        primaryGroupedPairs.add(pairKey(sorted[i].emailHash, sorted[j].emailHash));
      }
    }

    clusters.push({
      id: `primary:${normKey}`,
      displayName: sorted[0].fullName,
      kind: 'exact_primary',
      defaultSelectExtraForDeletion: true,
      items: sorted.map((rec, idx) => ({
        record: rec,
        recommendedAction: idx === 0 ? 'keep' : 'delete',
        matchRole: 'primary',
        reason:
          idx === 0
            ? 'Data utama dipertahankan'
            : 'Nama pendaftar 100% sama dengan data utama',
      })),
    });
  }

  // 2. 100% Exact match between primary name and another record's companion name
  const companionOwnersByName = new Map<
    string,
    { record: RegistrationRecord; companionRaw: string }[]
  >();
  for (const rec of records) {
    for (const comp of rec.companions) {
      if (isPlaceholderCompanionName(comp)) continue;
      const key = normalizePersonName(comp);
      if (key.length < 2) continue;
      const list = companionOwnersByName.get(key) ?? [];
      list.push({ record: rec, companionRaw: comp });
      companionOwnersByName.set(key, list);
    }
  }

  const emittedCrossRoleKeys = new Set<string>();
  for (const [normKey, primaryGroup] of byPrimaryName.entries()) {
    const companionMatches = companionOwnersByName.get(normKey);
    if (!companionMatches || companionMatches.length === 0) continue;

    const primaryRec = [...primaryGroup].sort(compareKeepPriority)[0];
    for (const compMatch of companionMatches) {
      const otherRec = compMatch.record;
      if (otherRec.emailHash === primaryRec.emailHash) continue;

      const pk = pairKey(primaryRec.emailHash, otherRec.emailHash);
      if (primaryGroupedPairs.has(pk) || emittedCrossRoleKeys.has(pk)) continue;
      emittedCrossRoleKeys.add(pk);

      const twoRecords = [primaryRec, otherRec].sort(compareKeepPriority);
      const keepRec = twoRecords[0];
      const deleteRec = twoRecords[1];

      const words = normKey.split(' ').filter((w) => w.length >= 2);
      const isMutual =
        keepRec.companions.some((c) => normalizePersonName(c) === normalizePersonName(deleteRec.fullName)) &&
        deleteRec.companions.some((c) => normalizePersonName(c) === normalizePersonName(keepRec.fullName));
      const isHighConfidence = words.length >= 2 || isMutual;

      clusters.push({
        id: `cross:${pk}`,
        displayName: primaryRec.fullName,
        kind: 'exact_cross_role',
        defaultSelectExtraForDeletion: isHighConfidence,
        items: [
          {
            record: keepRec,
            recommendedAction: 'keep',
            matchRole: keepRec.emailHash === primaryRec.emailHash ? 'primary' : 'companion',
            reason:
              keepRec.emailHash === primaryRec.emailHash
                ? 'Terdaftar sebagai pendaftar utama'
                : `Mendaftarkan "${compMatch.companionRaw}" sebagai anggota rombongan`,
          },
          {
            record: deleteRec,
            recommendedAction: 'delete',
            matchRole: deleteRec.emailHash === primaryRec.emailHash ? 'primary' : 'companion',
            reason: isMutual
              ? 'Pendaftaran silang 100% nama lengkap sama di kedua baris'
              : `Nama "${primaryRec.fullName}" tercatat ganda sebagai pendaftar & pendamping`,
          },
        ],
      });
    }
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

      const rowPhoneNorm = normalizePhoneKey(sanitizeSheetPhone(String(row[cols.phoneIdx] ?? '')));
      if (targetPhone && rowPhoneNorm === targetPhone) score += 30;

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
