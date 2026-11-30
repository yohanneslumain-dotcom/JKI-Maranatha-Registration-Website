import { auth } from '../firebase';
import { GOOGLE_SHEET_CONFIG } from '../constants/eventConfig';
import { parseAllSheetRows } from '../utils/googleSheetImport';
import {
  buildGoogleSheetValues,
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

export class SheetServerUnavailableError extends Error {
  constructor(message = 'Endpoint sinkronisasi server tidak tersedia di host ini.') {
    super(message);
    this.name = 'SheetServerUnavailableError';
  }
}

async function parseGoogleApiError(res: Response): Promise<{ message: string; reason: string }> {
  try {
    const body = await res.json();
    if (body?.error?.message) {
      const reason = String(
        body?.error?.details?.[0]?.reason ||
          body?.error?.errors?.[0]?.reason ||
          body?.error?.status ||
          ''
      );
      return { message: String(body.error.message), reason };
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
  const { message, reason } = await parseGoogleApiError(res);
  if (res.status === 403) {
    if (reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || message.toLowerCase().includes('insufficient authentication scopes')) {
      throw new SheetsAuthError(
        'Izin akses Google Sheets belum dicentang saat login Google. Klik "Ganti Akun" lalu centang izin Google Sheets (atau langsung gunakan tombol Kirim QR ke Email).'
      );
    }
    if (message.toLowerCase().includes('caller does not have permission')) {
      throw new Error(
        'Akun Google yang masuk belum diberi akses ke Google Sheet "Natal 2026 JKI Maranatha". Bagikan Sheet tersebut ke akun ini sebagai Editor jika ingin sinkronisasi Sheet (kirim email QR tetap bisa digunakan).'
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
  )}?fields=properties.title,sheets.properties.title`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    await throwSheetsResponseError(res);
  }

  const data = await res.json();
  const sheets = Array.isArray(data?.sheets) ? data.sheets : [];
  const firstSheetTitle = sheets[0]?.properties?.title;
  if (!firstSheetTitle) {
    throw new Error('Tab sheet pertama tidak ditemukan pada Google Sheet target.');
  }

  return {
    spreadsheetId,
    title: String(data?.properties?.title || GOOGLE_SHEET_CONFIG.spreadsheetTitle),
    firstSheetTitle: String(firstSheetTitle),
  };
}

export async function readSheetPreview(
  accessToken: string,
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<SheetSyncPreview> {
  const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
  const range = encodeURIComponent(formatSheetRange(meta.firstSheetTitle, 'A1:J2000'));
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

  return {
    meta,
    existingRowCount: Math.max(0, rows.length - 1),
    rows,
  };
}

export async function syncRegistrationsToGoogleSheet(
  accessToken: string,
  records: RegistrationRecord[],
  spreadsheetId: string = GOOGLE_SHEET_CONFIG.spreadsheetId
): Promise<{ meta: SpreadsheetMeta; syncedRows: number }> {
  const meta = await fetchSpreadsheetMeta(accessToken, spreadsheetId);
  const values = buildGoogleSheetValues(records);

  const clearRange = encodeURIComponent(formatSheetRange(meta.firstSheetTitle, 'A1:J1000'));
  const clearUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${clearRange}:clear`;

  const clearRes = await fetch(clearUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!clearRes.ok) {
    await throwSheetsResponseError(clearRes);
  }

  const writeRange = encodeURIComponent(formatSheetRange(meta.firstSheetTitle, 'A1'));
  const writeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${writeRange}?valueInputOption=RAW`;

  const writeRes = await fetch(writeUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      range: formatSheetRange(meta.firstSheetTitle, 'A1'),
      majorDimension: 'ROWS',
      values,
    }),
  });

  if (!writeRes.ok) {
    await throwSheetsResponseError(writeRes);
  }

  return {
    meta,
    syncedRows: records.length,
  };
}

async function requestSheetServerApi<T>(path: string, method: 'GET' | 'POST'): Promise<T> {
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
    const pairKey = `${normalizeEmail(item.email)}|${item.fullName.trim().toLowerCase()}`;

    if (existingHashes.has(emailHash) || existingEmailNamePairs.has(pairKey)) {
      skippedCount += 1;
      continue;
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

