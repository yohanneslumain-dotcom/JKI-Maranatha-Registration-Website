export type SheetImportServiceId = 'pagi' | 'sore';

export interface ParsedSheetRegistration {
  rowNumber: number;
  fullName: string;
  email: string;
  hasPlaceholderEmail: boolean;
  phone: string;
  serviceId: SheetImportServiceId;
  seatCount: number;
  companions: string[];
  rawTimestamp: string;
  createdAtMs: number;
  existingTicketCode?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[0-9+\-\s]{8,20}$/;
const TICKET_CODE_REGEX = /^MRN-[A-Z0-9]{6}$/;

export function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && cleaned[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function sanitizeSheetPhone(rawPhone: string): string {
  const stripped = rawPhone
    .replace(/^'+/, '')
    .replace(/[^\d+\-\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (PHONE_REGEX.test(stripped)) {
    return stripped;
  }

  const digitsOnly = rawPhone.replace(/\D/g, '');
  if (digitsOnly.length >= 8) {
    return digitsOnly.slice(0, 20);
  }

  return '';
}

export function parseSheetServiceId(rawService: string): SheetImportServiceId | null {
  const lower = rawService.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('sore') || lower.includes('17.00') || lower.includes('sesi 2')) {
    return 'sore';
  }
  if (lower.includes('pagi') || lower.includes('08.00') || lower.includes('sesi 1')) {
    return 'pagi';
  }
  return null;
}

export function parseSheetSeatCount(rawSeatCount: string): number {
  const match = rawSeatCount.match(/\d+/);
  if (!match) return 1;
  const parsed = Number.parseInt(match[0], 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(5, parsed);
}

export function parseSheetTimestampMs(rawTimestamp: string): number {
  const trimmed = rawTimestamp.trim();
  if (!trimmed) return Date.now();

  // Handle DD/MM/YYYY HH:mm:ss (Google Forms Indonesian / ID format)
  const dmyMatch = trimmed.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?)?/
  );
  if (dmyMatch) {
    const day = Number.parseInt(dmyMatch[1], 10);
    const month = Number.parseInt(dmyMatch[2], 10) - 1;
    const year = Number.parseInt(dmyMatch[3], 10);
    const hour = Number.parseInt(dmyMatch[4] || '0', 10);
    const min = Number.parseInt(dmyMatch[5] || '0', 10);
    const sec = Number.parseInt(dmyMatch[6] || '0', 10);
    const ms = Date.UTC(year, month, day, hour - 7, min, sec);
    if (Number.isFinite(ms)) return ms;
  }

  const fallback = Date.parse(trimmed);
  return Number.isFinite(fallback) ? fallback : Date.now();
}

function normalizeNameForCompare(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeSheetContentKey(
  serviceId: SheetImportServiceId,
  fullName: string,
  phone: string
): string {
  const nameKey = normalizeNameForCompare(fullName);
  const rawDigits = String(phone ?? '').replace(/\D/g, '');
  const phoneDigits = /^0+$/.test(rawDigits)
    ? ''
    : rawDigits.startsWith('62') && rawDigits.length >= 10
      ? `0${rawDigits.slice(2)}`
      : rawDigits;
  return `sheetdel|${serviceId}|${nameKey}|${phoneDigits}`;
}

export async function computeSheetContentSuppressionHash(
  serviceId: SheetImportServiceId,
  fullName: string,
  phone: string
): Promise<string> {
  return sha256Hex(normalizeSheetContentKey(serviceId, fullName, phone));
}

/**
 * Normalizes the raw companions field so it strictly satisfies firestore.rules:
 * companions.length === seatCount - 1, and each entry is 2..120 chars.
 */
export function normalizeSheetCompanions(
  rawCompanions: string,
  seatCount: number,
  primaryFullName: string
): string[] {
  const needed = Math.max(0, Math.min(4, seatCount - 1));
  if (needed === 0) return [];

  const cleanedRaw = rawCompanions.replace(/^'+/, '').trim();
  const primaryNormalized = normalizeNameForCompare(primaryFullName);

  const ignoreTokens = new Set(['-', '--', '---', '/', 'sendiri', 'tidak ada', 'none', 'kosong']);

  let tokens = cleanedRaw
    .split(/[,;\n]+|\s+-\s+|\s*\/\s*|\s+&\s+|\s+dan\s+/i)
    .map((part) => part.replace(/^[\s\-•*]+/, '').trim())
    .filter((part) => part.length > 0 && !ignoreTokens.has(part.toLowerCase()));

  // Some form respondents include their own name in "Nama Anggota Rombongan"
  if (tokens.length > needed) {
    const withoutPrimary = tokens.filter(
      (name) => normalizeNameForCompare(name) !== primaryNormalized
    );
    if (withoutPrimary.length >= needed) {
      tokens = withoutPrimary;
    }
  }

  // Handle cases where respondent typed space-separated first names like "Andy Cindy" for 2 companions
  if (tokens.length === 1 && needed > 1) {
    const words = tokens[0].split(/\s+/).filter((w) => w.length >= 2);
    if (words.length === needed) {
      tokens = words;
    }
  }

  const result: string[] = [];
  for (let i = 0; i < needed; i += 1) {
    let entry = (tokens[i] || '').trim();
    if (entry.length === 1) {
      entry = `${entry} (Pendamping)`;
    } else if (entry.length < 2) {
      entry = `Pendamping ${i + 1}`;
    }
    if (entry.length > 120) {
      entry = entry.slice(0, 120).trim();
    }
    result.push(entry);
  }

  return result;
}

export interface SheetColumnIndexes {
  timestampIdx: number;
  fullNameIdx: number;
  phoneIdx: number;
  serviceIdx: number;
  seatCountIdx: number;
  companionsIdx: number;
  emailIdx: number;
  ticketCodeIdx: number;
}

export function detectSheetColumns(headerRow: string[]): SheetColumnIndexes {
  const lowerHeaders = headerRow.map((h) => h.trim().toLowerCase());

  const findCol = (patterns: string[], fallbackIdx: number): number => {
    const idx = lowerHeaders.findIndex((h) => patterns.some((p) => h.includes(p)));
    return idx >= 0 ? idx : fallbackIdx;
  };

  return {
    timestampIdx: findCol(['timestamp', 'waktu daftar', 'waktu'], 0),
    fullNameIdx: findCol(['nama lengkap', 'nama pendaftar', 'nama'], 1),
    phoneIdx: findCol(['whatsapp', 'no. hp', 'nomor', 'hp', 'telepon'], 2),
    serviceIdx: findCol(['sesi ibadah', 'sesi'], 3),
    seatCountIdx: findCol(['jumlah kursi', 'kursi'], 4),
    companionsIdx: findCol(['anggota rombongan', 'pendamping', 'rombongan'], 5),
    emailIdx: findCol(['email', 'e-mail'], 6),
    ticketCodeIdx: findCol(['kode tiket', 'ticket'], -1),
  };
}

export async function parseAllSheetRows(
  rows: string[][]
): Promise<ParsedSheetRegistration[]> {
  if (rows.length < 2) return [];

  const columns = detectSheetColumns(rows[0]);
  const results: ParsedSheetRegistration[] = [];
  const seenEmails = new Set<string>();
  const seenEmailNamePairs = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || !row.some((cell) => cell.trim() !== '')) {
      continue;
    }

    const rawTimestamp = String(row[columns.timestampIdx] ?? '').trim();
    const fullName = String(row[columns.fullNameIdx] ?? '')
      .replace(/^'+/, '')
      .trim()
      .slice(0, 120);
    const parsedPhone = sanitizeSheetPhone(String(row[columns.phoneIdx] ?? ''));
    const phone = parsedPhone || '00000000';
    const serviceId = parseSheetServiceId(String(row[columns.serviceIdx] ?? ''));
    const seatCount = parseSheetSeatCount(String(row[columns.seatCountIdx] ?? '1'));
    const rawCompanions = String(row[columns.companionsIdx] ?? '');
    const rawEmail = String(row[columns.emailIdx] ?? '')
      .replace(/^'+/, '')
      .trim()
      .toLowerCase();
    const rawTicketCode =
      columns.ticketCodeIdx >= 0
        ? String(row[columns.ticketCodeIdx] ?? '').trim().toUpperCase()
        : '';

    if (fullName.length < 2 || !serviceId) {
      continue;
    }

    let email = rawEmail;
    let hasPlaceholderEmail = false;
    const normalizedNameKey = normalizeNameForCompare(fullName);

    if (!email || email.length < 5 || email.length > 150 || !EMAIL_REGEX.test(email)) {
      const fingerprint = `${rawTimestamp}|${fullName.toLowerCase()}|${phone.replace(/\D/g, '')}`;
      const shortDigest = (await sha256Hex(fingerprint)).slice(0, 12);
      email = `noemail.${shortDigest}@sheet.jkimaranatha.org`;
      hasPlaceholderEmail = true;
    } else {
      const emailNameKey = `${email}|${normalizedNameKey}`;
      if (seenEmails.has(email) && !seenEmailNamePairs.has(emailNameKey)) {
        // Another family member/registrant used the same Google Form email:
        // generate a deterministic alias so Firestore stores every Sheet row.
        const fingerprint = `${rawTimestamp}|${normalizedNameKey}|${phone.replace(/\D/g, '')}|${email}`;
        const shortDigest = (await sha256Hex(fingerprint)).slice(0, 12);
        email = `sheetdup.${shortDigest}@sheet.jkimaranatha.org`;
        hasPlaceholderEmail = true;
      } else {
        seenEmails.add(email);
        seenEmailNamePairs.add(emailNameKey);
      }
    }

    const companions = normalizeSheetCompanions(rawCompanions, seatCount, fullName);

    results.push({
      rowNumber: i + 1,
      fullName,
      email,
      hasPlaceholderEmail,
      phone,
      serviceId,
      seatCount,
      companions,
      rawTimestamp,
      createdAtMs: parseSheetTimestampMs(rawTimestamp),
      existingTicketCode: TICKET_CODE_REGEX.test(rawTicketCode) ? rawTicketCode : undefined,
    });
  }

  return results;
}

export interface SheetNameRecord {
  emailHash: string;
  fullName: string;
  companions: string[];
  phone: string;
}

export function extractNameRecordsFromSheetCsv(csvText: string): SheetNameRecord[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const columns = detectSheetColumns(rows[0]);
  const records: SheetNameRecord[] = [];

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || !row.some((cell) => cell.trim() !== '')) {
      continue;
    }

    const fullName = String(row[columns.fullNameIdx] ?? '')
      .replace(/^'+/, '')
      .trim()
      .slice(0, 120);
    if (fullName.length < 2) {
      continue;
    }

    const phone = sanitizeSheetPhone(String(row[columns.phoneIdx] ?? ''));
    const seatCount = parseSheetSeatCount(String(row[columns.seatCountIdx] ?? '1'));
    const rawCompanionCell = String(row[columns.companionsIdx] ?? '')
      .replace(/^'+/, '')
      .trim();
    const normalizedCompanions = normalizeSheetCompanions(rawCompanionCell, seatCount, fullName);
    const companions = rawCompanionCell
      ? [...normalizedCompanions, rawCompanionCell]
      : normalizedCompanions;

    records.push({
      emailHash: `sheet-${i + 1}`,
      fullName,
      companions,
      phone,
    });
  }

  return records;
}

