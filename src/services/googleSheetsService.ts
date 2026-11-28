import { GOOGLE_SHEET_CONFIG } from '../constants/eventConfig';
import {
  buildGoogleSheetValues,
  formatSheetRange,
  RegistrationRecord,
} from '../utils/registrationValidation';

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

export class SheetsAuthError extends Error {
  constructor(message = 'Sesi akses Google Sheets berakhir. Silakan masuk ulang dengan Google.') {
    super(message);
    this.name = 'SheetsAuthError';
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
  const range = encodeURIComponent(formatSheetRange(meta.firstSheetTitle, 'A1:J500'));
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

