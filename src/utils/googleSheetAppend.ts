import { detectSheetColumns, parseAllSheetRows } from './googleSheetImport';
import { hasRealPhone, normalizeEmail, RegistrationRecord } from './registrationValidation';

const SYNTHETIC_SHEET_EMAIL_REGEX = /^(noemail|sheetdup)\.[a-f0-9]{12}@sheet\.jkimaranatha\.org$/i;

export function isSyntheticSheetEmail(email: string): boolean {
  return SYNTHETIC_SHEET_EMAIL_REGEX.test(normalizeEmail(email));
}

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizePhoneDigits(phone: string): string {
  if (!hasRealPhone(phone)) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function formatTimestampForGoogleSheet(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : Date.now();
  const date = new Date(safeMs);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/**
 * Finds registrations stored in the web app database that are not yet present
 * in the Google Sheet, sorted chronologically so new rows append cleanly.
 */
export async function findRecordsMissingFromSheet(
  records: RegistrationRecord[],
  sheetRows: string[][]
): Promise<RegistrationRecord[]> {
  const parsedSheet = await parseAllSheetRows(sheetRows);

  const sheetEmails = new Set<string>();
  const sheetNamePhoneKeys = new Set<string>();

  for (const row of parsedSheet) {
    sheetEmails.add(normalizeEmail(row.email));
    sheetNamePhoneKeys.add(`${normalizeNameKey(row.fullName)}|${normalizePhoneDigits(row.phone)}`);
  }

  const missing = records.filter((rec) => {
    const email = normalizeEmail(rec.email);
    const namePhoneKey = `${normalizeNameKey(rec.fullName)}|${normalizePhoneDigits(rec.phone)}`;
    if (sheetEmails.has(email)) return false;
    if (sheetNamePhoneKeys.has(namePhoneKey)) return false;
    return true;
  });

  return [...missing].sort((a, b) => a.createdAtMs - b.createdAtMs);
}

/**
 * Formats a RegistrationRecord into cells aligned with the Google Sheet's
 * existing header columns so appending never breaks Google Forms layout.
 */
export function formatRecordAsSheetRow(
  record: RegistrationRecord,
  headerRow: string[]
): (string | number)[] {
  const safeHeader =
    headerRow.length > 0
      ? headerRow
      : [
          'Timestamp',
          'Nama Lengkap',
          'Nomor WhatsApp / HP',
          'Sesi Ibadah',
          'Jumlah Kursi yang Dipesan',
          'Nama Anggota Rombongan',
          'Email address',
        ];

  const cols = detectSheetColumns(safeHeader);
  const lowerHeaders = safeHeader.map((h) => h.trim().toLowerCase());
  const checkInIdx = lowerHeaders.findIndex((h) => h.includes('check-in') || h.includes('status'));

  const maxIdx = Math.max(
    safeHeader.length - 1,
    cols.timestampIdx,
    cols.fullNameIdx,
    cols.phoneIdx,
    cols.serviceIdx,
    cols.seatCountIdx,
    cols.companionsIdx,
    cols.emailIdx,
    cols.ticketCodeIdx,
    checkInIdx
  );

  const row: (string | number)[] = Array(maxIdx + 1).fill('');

  const sessionText =
    record.serviceId === 'pagi' ? 'Pagi (08.00 WIB)' : 'Sore (17.00 WIB)';
  const seatLabel =
    record.seatCount === 1
      ? '1 Kursi (Hanya sendiri)'
      : `${record.seatCount} Kursi (Termasuk saya)`;
  const companionsText = record.companions.length > 0 ? record.companions.join(', ') : '-';
  const emailCell = isSyntheticSheetEmail(record.email) ? '' : record.email;
  const phoneCell = hasRealPhone(record.phone) ? record.phone : '';

  row[cols.timestampIdx] = formatTimestampForGoogleSheet(record.createdAtMs);
  row[cols.fullNameIdx] = record.fullName;
  row[cols.phoneIdx] = phoneCell;
  row[cols.serviceIdx] = sessionText;
  row[cols.seatCountIdx] = seatLabel;
  row[cols.companionsIdx] = companionsText;
  row[cols.emailIdx] = emailCell;

  if (cols.ticketCodeIdx >= 0) {
    row[cols.ticketCodeIdx] = record.ticketCode;
  }
  if (checkInIdx >= 0) {
    row[checkInIdx] = record.checkedIn ? 'Sudah Hadir' : 'Belum Hadir';
  }

  return row;
}

export function buildAppendValuesForSheet(
  missingRecords: RegistrationRecord[],
  headerRow: string[]
): (string | number)[][] {
  return missingRecords.map((rec) => formatRecordAsSheetRow(rec, headerRow));
}

export function columnIndexToA1Letter(zeroBasedIndex: number): string {
  let n = Math.max(0, Math.floor(zeroBasedIndex));
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

/**
 * Returns the 1-indexed row number of the last row containing any non-empty cell.
 * Anchoring Sheets API `:append` on this row prevents inserting into an empty gap
 * row (e.g., blank row 2 right below the header) above existing responses.
 */
export function findLastNonEmptyRowNumber(rows: string[][]): number {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')) {
      return i + 1;
    }
  }
  return 1;
}

export function buildAppendRangeA1(rows: string[][], headerRow: string[]): string {
  const lastRow = findLastNonEmptyRowNumber(rows);
  const colCount = Math.max(1, headerRow.length || rows[0]?.length || 7);
  const lastCol = columnIndexToA1Letter(colCount - 1);
  return `A${lastRow}:${lastCol}${lastRow}`;
}
