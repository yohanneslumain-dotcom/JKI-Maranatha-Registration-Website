import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { GOOGLE_SHEET_CONFIG } from '../constants/eventConfig';
import {
  findMatchingSheetRowNumbersForDeletion,
  findMatchingStaticCheckInRowsForDeletion,
} from '../utils/duplicateNameCleanup';
import {
  buildAppendRangeA1,
  buildAppendValuesForSheet,
  findRecordsMissingFromSheet,
} from '../utils/googleSheetAppend';
import {
  defaultCheckInTabTitle,
  planCheckInTabUpdates,
  resolveCheckInTabTitle,
} from '../utils/googleSheetCheckIn';
import { ServiceId } from '../constants/eventConfig';
import {
  computeSheetContentSuppressionHash,
  parseAllSheetRows,
} from '../utils/googleSheetImport';
import {
  formatSheetRange,
  hashEmailSha256,
  normalizeEmail,
  RegistrationRecord,
} from '../utils/registrationValidation';
import { DuplicateEmailError, QuotaFullError, submitChristmasRegistration } from './registrationService';

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  firstSheetTitle: string;
  sheetTitles: string[];
  sheetIdsByTitle: Record<string, number>;
}

export interface DeleteSheetRowsResult {
  deletedMainRows: number;
  deletedCheckInRows: number;
  unmatchedInSheetCount: number;
}

export interface CheckInSheetSyncResult {
  pagiTabTitle: string | null;
  soreTabTitle: string | null;
  pagiUpdated: number;
  pagiInserted: number;
  soreUpdated: number;
  soreInserted: number;
  alreadySyncedCount: number;
}

export interface SheetSyncPreview {
  meta: SpreadsheetMeta;
  existingRowCount: number;
  rows: string[][];
}

export interface ServerSheetSyncStatus {
  status: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAtMs: number | null;
  lastImportedCount: number;
  totalImportedSinceStart: number;
  totalSheetRows: number;
  skippedExistingCount: number;
  failedRowCount: number;
  lastError: string | null;
  autoSyncIntervalSeconds: number;
}

export class SheetsAuthError extends Error {
  constructor(message = 'Sesi akses Google Sheets berakhir. Silakan masuk ulang dengan Google.') {
    super(message);
    this.name = 'SheetsAuthError';
  }
}

export class SheetsApiDisabledError extends Error {
  public readonly activationUrl?: string;
  constructor(message: string, activationUrl?: string) {
    super(message);
    this.name = 'SheetsApiDisabledError';
    this.activationUrl = activationUrl;
  }
}

export class SheetServerUnavailableError extends Error {
  constructor(message = 'Endpoint sinkronisasi server tidak tersedia di host ini.') {
    super(message);
    this.name = 'SheetServerUnavailableError';
  }
}

async function parseGoogleApiError(res: Response): Promise<{
  message: string;
  reason: string;
  activationUrl?: string;
}> {
  try {
    const body = await res.json();
    if (body?.error?.message) {
      const details = Array.isArray(body?.error?.details) ? body.error.details : [];
      const reason = String(
        details[0]?.reason ||
          body?.error?.errors?.[0]?.reason ||
          body?.error?.status ||
          ''
      );
      let activationUrl: string | undefined;
      for (const d of details) {
        const metaUrl = d?.metadata?.activationUrl;
        if (typeof metaUrl === 'string' && metaUrl.startsWith('https://')) {
          activationUrl = metaUrl;
          break;
        }
      }
      if (!activationUrl) {
        const match = String(body.error.message).match(
          /https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/api\/sheets\.googleapis\.com[^\s)]*/i
        );
        if (match) activationUrl = match[0];
      }
      return { message: String(body.error.message), reason, activationUrl };
    }
  } catch {
    // ignore JSON parse failure
  }
  return { message: `Permintaan Google Sheets gagal (HTTP ${res.status}).`, reason: '' };
}

async function throwSheetsResponseError(res: Response): Promise<never> {
  if (res.status === 401) {
    throw new SheetsAuthError();
  }
  const { message, reason, activationUrl } = await parseGoogleApiError(res);
  if (res.status === 403) {
    if (
      reason === 'SERVICE_DISABLED' ||
      message.toLowerCase().includes('has not been used in project') ||
      message.toLowerCase().includes('it is disabled')
    ) {
      throw new SheetsApiDisabledError(
        'Google Sheets API baru saja diaktifkan atau masih menunggu propagasi di Google Cloud. Tunggu 1–2 menit lalu klik "Muat Status Sheet", atau buka tautan Console di bawah untuk memastikan statusnya aktif.',
        activationUrl
      );
    }
    if (reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || message.toLowerCase().includes('insufficient authentication scopes')) {
      throw new SheetsAuthError(
        'Izin akses Google Sheets belum dicentang saat login Google. Klik "Ganti Akun" lalu centang izin Google Sheets (atau langsung gunakan tombol Kirim QR ke Email).'
      );
    }
    if (message.toLowerCase().includes('caller does not have permission')) {
      throw new Error(
        'Akun Google yang masuk belum diberi akses ke Google Sheet "Natal 2026 JKI Maranatha". Bagikan Sheet tersebut ke akun ini sebagai Editor jika ingin menambahkan data ke Sheet.'
      );
    }
  }
  throw new Error(message);
}

export async function fetchSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<SpreadsheetMeta> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets.properties(sheetId,title)`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    await throwSheetsResponseError(res);
  }

  const data = await res.json();
  const sheets = Array.isArray(data?.sheets) ? data.sheets : [];
  const sheetTitles: string[] = [];
  const sheetIdsByTitle: Record<string, number> = {};

  for (const s of sheets as { properties?: { sheetId?: unknown; title?: unknown } }[]) {
    const title = String(s?.properties?.title ?? '').trim();
    if (!title) continue;
    sheetTitles.push(title);
    if (typeof s?.properties?.sheetId === 'number' && Number.isFinite(s.properties.sheetId)) {
      sheetIdsByTitle[title] = s.properties.sheetId;
    }
  }

  const firstSheetTitle = sheetTitles[0];
  if (!firstSheetTitle) {
    throw new Error('Tab sheet pertama tidak ditemukan pada Google Sheet target.');
  }

  return {
    spreadsheetId,
    title: String(data?.properties?.title || GOOGLE_SHEET_CONFIG.spreadsheetTitle),
    firstSheetTitle,
    sheetTitles,
    sheetIdsByTitle,
  };
}

export async function readSheetPreview(
  accessToken: string,
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<SheetSyncPreview> {
  const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
  const range = encodeURIComponent(formatSheetRange(meta.firstSheetTitle, 'A1:J5000'));
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${range}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    await throwSheetsResponseError(res);
  }

  const data = await res.json();
  const rows: string[][] = Array.isArray(data?.values)
    ? data.values.map((r: unknown[]) => r.map((cell) => String(cell ?? '')))
    : [];
  const nonEmptyResponseCount = rows
    .slice(1)
    .filter((r) => r.some((cell) => cell.trim() !== '')).length;

  return {
    meta,
    existingRowCount: nonEmptyResponseCount,
    rows,
  };
}

export async function appendMissingRegistrationsToGoogleSheet(
  accessToken: string,
  records: RegistrationRecord[],
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<{ meta: SpreadsheetMeta; appendedCount: number; totalExistingRows: number }> {
  const preview = await readSheetPreview(accessToken, spreadsheetId);
  const missing = await findRecordsMissingFromSheet(records, preview.rows);

  if (missing.length === 0) {
    return {
      meta: preview.meta,
      appendedCount: 0,
      totalExistingRows: preview.existingRowCount,
    };
  }

  const headerRow = preview.rows[0] ?? [];
  const valuesToAppend = buildAppendValuesForSheet(missing, headerRow);
  const anchorRangeA1 = buildAppendRangeA1(preview.rows, headerRow);

  const appendRange = encodeURIComponent(
    formatSheetRange(preview.meta.firstSheetTitle, anchorRangeA1)
  );
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${appendRange}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

  const appendRes = await fetch(appendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: valuesToAppend,
    }),
  });

  if (!appendRes.ok) {
    await throwSheetsResponseError(appendRes);
  }

  return {
    meta: preview.meta,
    appendedCount: missing.length,
    totalExistingRows: preview.existingRowCount,
  };
}

async function readSheetTabValues(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  rangeA1: string,
  valueRenderOption: 'FORMATTED_VALUE' | 'FORMULA' = 'FORMATTED_VALUE'
): Promise<string[][]> {
  const range = encodeURIComponent(formatSheetRange(tabTitle, rangeA1));
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${range}?valueRenderOption=${valueRenderOption}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    await throwSheetsResponseError(res);
  }

  const data = await res.json();
  return Array.isArray(data?.values)
    ? data.values.map((r: unknown[]) => r.map((cell) => String(cell ?? '')))
    : [];
}

async function batchUpdateSheetValues(
  accessToken: string,
  spreadsheetId: string,
  data: { range: string; values: (string | number | boolean)[][] }[]
): Promise<void> {
  if (data.length === 0) return;

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values:batchUpdate`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data,
    }),
  });

  if (!res.ok) {
    await throwSheetsResponseError(res);
  }
}

async function ensureSessionCheckInTabExists(
  accessToken: string,
  spreadsheetId: string,
  sheetTitles: string[],
  serviceId: ServiceId
): Promise<string> {
  const existing = resolveCheckInTabTitle(sheetTitles, serviceId);
  if (existing) {
    return existing;
  }

  const newTitle = defaultCheckInTabTitle(serviceId);
  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const createRes = await fetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: newTitle,
            },
          },
        },
      ],
    }),
  });

  if (!createRes.ok) {
    await throwSheetsResponseError(createRes);
  }

  await batchUpdateSheetValues(accessToken, spreadsheetId, [
    {
      range: formatSheetRange(newTitle, 'A1:D1'),
      values: [['Checklist', 'Nama Lengkap', 'Jumlah Kursi', 'Nama Rombongan']],
    },
  ]);

  return newTitle;
}

export async function syncCheckInRecordsToSessionTabs(
  accessToken: string,
  recordsToSync: RegistrationRecord[],
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<CheckInSheetSyncResult> {
  const pagiRecords = recordsToSync.filter((r) => r.serviceId === 'pagi');
  const soreRecords = recordsToSync.filter((r) => r.serviceId === 'sore');

  const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
  const result: CheckInSheetSyncResult = {
    pagiTabTitle: resolveCheckInTabTitle(meta.sheetTitles, 'pagi'),
    soreTabTitle: resolveCheckInTabTitle(meta.sheetTitles, 'sore'),
    pagiUpdated: 0,
    pagiInserted: 0,
    soreUpdated: 0,
    soreInserted: 0,
    alreadySyncedCount: 0,
  };

  const sessionsToProcess: { serviceId: ServiceId; list: RegistrationRecord[] }[] = [];
  if (pagiRecords.length > 0) sessionsToProcess.push({ serviceId: 'pagi', list: pagiRecords });
  if (soreRecords.length > 0) sessionsToProcess.push({ serviceId: 'sore', list: soreRecords });

  for (const { serviceId, list } of sessionsToProcess) {
    const tabTitle = await ensureSessionCheckInTabExists(
      accessToken,
      spreadsheetId,
      meta.sheetTitles,
      serviceId
    );
    if (serviceId === 'pagi') result.pagiTabTitle = tabTitle;
    else result.soreTabTitle = tabTitle;

    let [displayRows, formulaRows] = await Promise.all([
      readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A1:D5000', 'FORMATTED_VALUE'),
      readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A2:D2', 'FORMULA'),
    ]);

    let plan = planCheckInTabUpdates({
      tabTitle,
      records: list,
      displayRows,
      formulaRow2: formulaRows[0] ?? [],
    });

    if (plan.needsFormResponseAppend.length > 0) {
      await appendMissingRegistrationsToGoogleSheet(
        accessToken,
        plan.needsFormResponseAppend,
        spreadsheetId
      );
      [displayRows, formulaRows] = await Promise.all([
        readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A1:D5000', 'FORMATTED_VALUE'),
        readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A2:D2', 'FORMULA'),
      ]);
      plan = planCheckInTabUpdates({
        tabTitle,
        records: list,
        displayRows,
        formulaRow2: formulaRows[0] ?? [],
      });
    }

    if (plan.updates.length > 0) {
      await batchUpdateSheetValues(accessToken, spreadsheetId, plan.updates);
    }

    if (serviceId === 'pagi') {
      result.pagiUpdated += plan.updatedExistingCount;
      result.pagiInserted += plan.insertedNewCount;
    } else {
      result.soreUpdated += plan.updatedExistingCount;
      result.soreInserted += plan.insertedNewCount;
    }
    result.alreadySyncedCount += plan.alreadySyncedCount;
  }

  return result;
}

export async function deleteRecordsFromGoogleSheet(
  accessToken: string,
  recordsToDelete: RegistrationRecord[],
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<DeleteSheetRowsResult> {
  if (recordsToDelete.length === 0) {
    return {
      deletedMainRows: 0,
      deletedCheckInRows: 0,
      unmatchedInSheetCount: 0,
    };
  }

  const preview = await readSheetPreview(accessToken, spreadsheetId);
  const firstSheetId = preview.meta.sheetIdsByTitle[preview.meta.firstSheetTitle];
  const requests: {
    deleteDimension: {
      range: {
        sheetId: number;
        dimension: 'ROWS';
        startIndex: number;
        endIndex: number;
      };
    };
  }[] = [];

  const mainMatch = findMatchingSheetRowNumbersForDeletion(recordsToDelete, preview.rows);
  if (typeof firstSheetId === 'number') {
    for (const rowNumber of mainMatch.matchedRowNumbersDesc) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: firstSheetId,
            dimension: 'ROWS',
            startIndex: rowNumber - 1,
            endIndex: rowNumber,
          },
        },
      });
    }
  }

  let deletedCheckInRows = 0;
  for (const serviceId of ['pagi', 'sore'] as const) {
    const sessionRecords = recordsToDelete.filter((r) => r.serviceId === serviceId);
    if (sessionRecords.length === 0) continue;

    const tabTitle = resolveCheckInTabTitle(preview.meta.sheetTitles, serviceId);
    if (!tabTitle) continue;
    const tabSheetId = preview.meta.sheetIdsByTitle[tabTitle];
    if (typeof tabSheetId !== 'number') continue;

    const [displayRows, formulaRows] = await Promise.all([
      readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A1:D5000', 'FORMATTED_VALUE'),
      readSheetTabValues(accessToken, spreadsheetId, tabTitle, 'A2:D2', 'FORMULA'),
    ]);

    const staticRowNumbersDesc = findMatchingStaticCheckInRowsForDeletion(
      sessionRecords,
      displayRows,
      formulaRows[0] ?? []
    );
    for (const rowNumber of staticRowNumbersDesc) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: tabSheetId,
            dimension: 'ROWS',
            startIndex: rowNumber - 1,
            endIndex: rowNumber,
          },
        },
      });
      deletedCheckInRows += 1;
    }
  }

  if (requests.length > 0) {
    const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`;

    const res = await fetch(batchUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    });

    if (!res.ok) {
      await throwSheetsResponseError(res);
    }
  }

  return {
    deletedMainRows: typeof firstSheetId === 'number' ? mainMatch.matchedRowNumbersDesc.length : 0,
    deletedCheckInRows,
    unmatchedInSheetCount: mainMatch.unmatchedEmailHashes.length,
  };
}

const sessionDeletedHashes = new Set<string>();

async function requestSheetServerApi<T>(
  path: string,
  method: 'GET' | 'POST',
  bodyPayload?: unknown
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Silakan masuk ke Portal Panitia terlebih dahulu.');
  }
  const idToken = await user.getIdToken();

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: bodyPayload !== undefined ? JSON.stringify(bodyPayload) : undefined,
    });
  } catch {
    throw new SheetServerUnavailableError();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new SheetServerUnavailableError();
  }

  const body = (await res.json()) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(body.error || `Gagal sinkronisasi server (HTTP ${res.status}).`);
  }

  return body;
}

export function getServerSheetSyncStatus(): Promise<ServerSheetSyncStatus> {
  return requestSheetServerApi<ServerSheetSyncStatus>('/api/sheets/sync-status', 'GET');
}

export function triggerServerSheetSyncNow(): Promise<ServerSheetSyncStatus> {
  return requestSheetServerApi<ServerSheetSyncStatus>('/api/sheets/sync-now', 'POST');
}

export async function markDeletedRecordsOnServer(emailHashes: string[]): Promise<void> {
  for (const h of emailHashes) {
    const clean = h.trim().toLowerCase();
    if (clean) sessionDeletedHashes.add(clean);
  }
  try {
    await requestSheetServerApi<{ ok: boolean; totalSuppressed: number }>(
      '/api/sheets/mark-deleted',
      'POST',
      { emailHashes }
    );
  } catch {
    // Best effort on static hosts
  }
}

export async function fetchServerRawSheetRows(): Promise<string[][]> {
  const data = await requestSheetServerApi<{ rows: string[][] }>('/api/sheets/raw-rows', 'GET');
  return Array.isArray(data.rows) ? data.rows : [];
}

export async function importNewRowsFromSheetValues(
  rows: string[][],
  existingRecords: RegistrationRecord[]
): Promise<{ importedCount: number; skippedCount: number; totalSheetRows: number }> {
  const parsed = await parseAllSheetRows(rows);
  const existingHashes = new Set(existingRecords.map((r) => r.emailHash));
  const existingEmailNamePairs = new Set(
    existingRecords.map(
      (r) => `${normalizeEmail(r.email)}|${r.fullName.trim().toLowerCase()}`
    )
  );

  let importedCount = 0;
  let skippedCount = 0;

  for (const item of parsed) {
    const emailHash = await hashEmailSha256(item.email);
    const contentHash = await computeSheetContentSuppressionHash(
      item.serviceId,
      item.fullName,
      item.phone
    );
    const pairKey = `${normalizeEmail(item.email)}|${item.fullName.trim().toLowerCase()}`;

    if (
      existingHashes.has(emailHash) ||
      existingEmailNamePairs.has(pairKey) ||
      sessionDeletedHashes.has(emailHash.toLowerCase()) ||
      sessionDeletedHashes.has(contentHash.toLowerCase())
    ) {
      skippedCount += 1;
      continue;
    }

    try {
      const [deletedSnap, contentDeletedSnap] = await Promise.all([
        getDoc(doc(db, 'deletedSheetLocks', emailHash)),
        getDoc(doc(db, 'deletedSheetLocks', contentHash)),
      ]);
      if (deletedSnap.exists() || contentDeletedSnap.exists()) {
        sessionDeletedHashes.add(emailHash.toLowerCase());
        skippedCount += 1;
        continue;
      }
    } catch {
      // Proceed to transaction which is also protected by firestore.rules
    }

    try {
      await submitChristmasRegistration({
        fullName: item.fullName,
        email: item.email,
        phone: item.phone,
        serviceId: item.serviceId,
        seatCount: item.seatCount,
        companions: item.companions,
      });
      existingHashes.add(emailHash);
      existingEmailNamePairs.add(pairKey);
      importedCount += 1;
    } catch (err) {
      if (err instanceof DuplicateEmailError || err instanceof QuotaFullError) {
        skippedCount += 1;
      } else {
        skippedCount += 1;
      }
    }
  }

  return {
    importedCount,
    skippedCount,
    totalSheetRows: parsed.length,
  };
}

