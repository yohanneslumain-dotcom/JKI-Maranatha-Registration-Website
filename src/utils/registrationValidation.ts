import { EVENT_INFO, ServiceId } from '../constants/eventConfig';
import { findIntraFormDuplicateNames } from './nameRegistry';

export interface ServiceQuotaState {
  serviceId: ServiceId;
  capacity: number;
  bookedSeats: number;
  isOpen: boolean;
}

export interface RegistrationFormInput {
  fullName: string;
  email: string;
  phone: string;
  serviceId: ServiceId | '';
  seatCount: number;
  companions: string[];
}

export interface SanitizedRegistrationPayload {
  fullName: string;
  email: string;
  phone: string;
  serviceId: ServiceId;
  seatCount: number;
  companions: string[];
}

export interface AdminRegistrationEditInput {
  fullName: string;
  email: string;
  phone: string;
  serviceId: ServiceId;
  seatCount: number;
  companions: string[];
  checkedIn: boolean;
}

export interface SanitizedAdminEditPayload extends SanitizedRegistrationPayload {
  checkedIn: boolean;
}

export interface QuotaDeltaResult {
  sameSession: boolean;
  oldBookedNext: number;
  newBookedNext: number;
  additionalSeatsNeededOnTarget: number;
  exceedsCapacity: boolean;
  targetRemainingBeforeEdit: number;
}

export interface ValidationErrors {
  fullName?: string;
  email?: string;
  phone?: string;
  serviceId?: string;
  seatCount?: string;
  companions?: Record<number, string>;
  general?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrors;
  sanitized?: SanitizedRegistrationPayload;
}

export interface RegistrationRecord {
  emailHash: string;
  email: string;
  fullName: string;
  phone: string;
  serviceId: ServiceId;
  seatCount: number;
  companions: string[];
  ticketCode: string;
  checkedIn: boolean;
  createdAtMs: number;
}

// Verbatim patterns synchronized with firebase-blueprint.json & firestore.rules
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^0[0-9\-\s]{7,19}$/;
export const PHONE_DIGITS_REGEX = /^0[1-9]\d{6,14}$/;
export const OPTIONAL_PLACEHOLDER_PHONE = '00000000';
export const TICKET_CODE_REGEX = /^MRN-[A-Z0-9]{6}$/;
export const EMAIL_HASH_REGEX = /^[a-f0-9]{64}$/;
export const SYNTHETIC_PLACEHOLDER_EMAIL_REGEX =
  /^(noemail|sheetdup)\.[a-f0-9]{12}@sheet\.jkimaranatha\.org$/i;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function hasRealEmail(email: string): boolean {
  const clean = normalizeEmail(email);
  return clean.length > 0 && !SYNTHETIC_PLACEHOLDER_EMAIL_REGEX.test(clean);
}

export function hasRealPhone(phone: string): boolean {
  const trimmed = String(phone ?? '').trim();
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && !/^0+$/.test(digits);
}

export function validatePhoneInput(rawPhone: string): string | undefined {
  const phone = rawPhone.trim();
  if (!phone) {
    return undefined;
  }
  if (!phone.startsWith('0')) {
    return 'Nomor WhatsApp / HP harus diawali angka 0 (contoh: 081234567890).';
  }
  const digitsOnly = phone.replace(/[\s-]/g, '');
  if (!PHONE_REGEX.test(phone) || !PHONE_DIGITS_REGEX.test(digitsOnly)) {
    return 'Masukkan nomor WhatsApp / HP yang valid diawali angka 0 (8–16 digit angka).';
  }
  return undefined;
}

export async function hashEmailSha256(email: string): Promise<string> {
  const normalized = normalizeEmail(email);
  const encoded = new TextEncoder().encode(normalized);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildOptionalPlaceholderEmail(
  fullName: string,
  phone: string,
  serviceId: ServiceId
): Promise<string> {
  const normalizedName = fullName.trim().toLowerCase().replace(/\s+/g, ' ');
  const phoneDigits = phone.replace(/\D/g, '');
  const digest = await hashEmailSha256(`${normalizedName}|${phoneDigits}|${serviceId}`);
  return `noemail.${digest.slice(0, 12)}@sheet.jkimaranatha.org`;
}

const TICKET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateTicketCode(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += TICKET_ALPHABET[bytes[i] % TICKET_ALPHABET.length];
  }
  return `MRN-${suffix}`;
}

export function calculateQuotaSummary(quota: ServiceQuotaState): {
  remaining: number;
  percentUsed: number;
  isFull: boolean;
  isClosed: boolean;
  isAvailable: boolean;
} {
  const capacity = Math.max(1, quota.capacity);
  const booked = Math.max(0, Math.min(quota.bookedSeats, capacity));
  const remaining = Math.max(0, capacity - booked);
  const percentUsed = Math.min(100, Math.round((booked / capacity) * 100));
  const isFull = remaining === 0;
  const isClosed = !quota.isOpen || isFull;
  const isAvailable = !isClosed;
  return { remaining, percentUsed, isFull, isClosed, isAvailable };
}

export function shouldAutoCloseSession(quota: ServiceQuotaState): boolean {
  const capacity = Math.max(1, quota.capacity);
  return quota.isOpen && quota.bookedSeats >= capacity;
}

export function canReopenSession(quota: ServiceQuotaState): boolean {
  const capacity = Math.max(1, quota.capacity);
  return !quota.isOpen && quota.bookedSeats < capacity;
}

export function resizeCompanionsList(current: string[], newSeatCount: number): string[] {
  const requiredCompanions = Math.max(0, Math.min(EVENT_INFO.maxSeatsPerRegistration - 1, newSeatCount - 1));
  if (requiredCompanions === 0) {
    return [];
  }
  const next = current.slice(0, requiredCompanions);
  while (next.length < requiredCompanions) {
    next.push('');
  }
  return next;
}

export function validateRegistrationInput(
  input: RegistrationFormInput,
  quotas: Record<ServiceId, ServiceQuotaState>
): ValidationResult {
  const errors: ValidationErrors = {};

  const fullName = input.fullName.trim();
  const email = normalizeEmail(input.email);
  const phone = input.phone.trim();
  const seatCount = Number(input.seatCount);

  if (fullName.length < 2) {
    errors.fullName = 'Nama lengkap wajib diisi (minimal 2 karakter).';
  } else if (fullName.length > 120) {
    errors.fullName = 'Nama lengkap maksimal 120 karakter.';
  }

  if (email && (email.length < 5 || email.length > 150 || !EMAIL_REGEX.test(email))) {
    errors.email = 'Format alamat email tidak valid. Contoh: nama@email.com';
  }

  const phoneError = validatePhoneInput(phone);
  if (phoneError) {
    errors.phone = phoneError;
  }

  if (input.serviceId !== 'pagi' && input.serviceId !== 'sore') {
    errors.serviceId = 'Silakan pilih 1 sesi ibadah Natal (Pagi atau Sore).';
  }

  if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > EVENT_INFO.maxSeatsPerRegistration) {
    errors.seatCount = `Jumlah orang harus antara 1 sampai ${EVENT_INFO.maxSeatsPerRegistration} orang.`;
  }

  // Enforce mandatory companion names whenever bringing other people (seatCount > 1)
  const requiredCompanions = Number.isInteger(seatCount) && seatCount > 1 ? seatCount - 1 : 0;
  const sanitizedCompanions: string[] = [];

  if (requiredCompanions > 0) {
    const companionErrors: Record<number, string> = {};
    for (let i = 0; i < requiredCompanions; i += 1) {
      const name = (input.companions[i] ?? '').trim();
      if (name.length < 2) {
        companionErrors[i] = `Nama lengkap pendamping ke-${i + 1} wajib diisi.`;
      } else if (name.length > 120) {
        companionErrors[i] = `Nama pendamping ke-${i + 1} maksimal 120 karakter.`;
      } else if (name === '-' || name === '--') {
        companionErrors[i] = `Tuliskan nama asli pendamping ke-${i + 1} (bukan tanda strip).`;
      } else {
        sanitizedCompanions.push(name);
      }
    }
    const intraDuplicates = findIntraFormDuplicateNames(fullName, input.companions.slice(0, requiredCompanions));
    for (const [idxStr, msg] of Object.entries(intraDuplicates)) {
      const idx = Number(idxStr);
      if (!companionErrors[idx]) {
        companionErrors[idx] = msg;
      }
    }
    if (Object.keys(companionErrors).length > 0) {
      errors.companions = companionErrors;
    }
  }

  // Validate session quota availability
  if (input.serviceId === 'pagi' || input.serviceId === 'sore') {
    const quota = quotas[input.serviceId];
    const { remaining, isFull } = calculateQuotaSummary(quota);
    if (!quota.isOpen) {
      errors.serviceId = 'Pendaftaran untuk sesi yang dipilih saat ini sedang ditutup.';
    } else if (isFull) {
      errors.serviceId = `Kuota ${quota.capacity} kursi untuk sesi ini telah penuh dan pendaftaran ditutup otomatis. Silakan pilih sesi lainnya.`;
    } else if (Number.isInteger(seatCount) && seatCount > remaining) {
      errors.seatCount = `Sisa kuota pada sesi ini tinggal ${remaining} kursi.`;
    }
  }

  const hasErrors =
    Boolean(errors.fullName) ||
    Boolean(errors.email) ||
    Boolean(errors.phone) ||
    Boolean(errors.serviceId) ||
    Boolean(errors.seatCount) ||
    Boolean(errors.general) ||
    Boolean(errors.companions && Object.keys(errors.companions).length > 0);

  if (hasErrors) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: {
      fullName,
      email,
      phone,
      serviceId: input.serviceId as ServiceId,
      seatCount,
      companions: sanitizedCompanions,
    },
  };
}

export function computeAdminQuotaAdjustments(
  oldServiceId: ServiceId,
  oldSeatCount: number,
  nextServiceId: ServiceId,
  nextSeatCount: number,
  quotas: Record<ServiceId, ServiceQuotaState>
): QuotaDeltaResult {
  const safeOldSeats = Math.max(1, Math.round(oldSeatCount));
  const safeNextSeats = Math.max(1, Math.round(nextSeatCount));
  const oldQuota = quotas[oldServiceId];
  const nextQuota = quotas[nextServiceId];
  const nextCapacity = Math.max(1, nextQuota.capacity);
  const currentNextBooked = Math.max(0, nextQuota.bookedSeats);
  const targetRemainingBeforeEdit = Math.max(0, nextCapacity - currentNextBooked);

  if (oldServiceId === nextServiceId) {
    const delta = safeNextSeats - safeOldSeats;
    const newBookedNext = Math.max(0, currentNextBooked + delta);
    const exceedsCapacity = delta > 0 && newBookedNext > nextCapacity;
    return {
      sameSession: true,
      oldBookedNext: newBookedNext,
      newBookedNext,
      additionalSeatsNeededOnTarget: Math.max(0, delta),
      exceedsCapacity,
      targetRemainingBeforeEdit,
    };
  }

  const currentOldBooked = Math.max(0, oldQuota.bookedSeats);
  const oldBookedNext = Math.max(0, currentOldBooked - safeOldSeats);
  const newBookedNext = currentNextBooked + safeNextSeats;
  const exceedsCapacity = newBookedNext > nextCapacity;

  return {
    sameSession: false,
    oldBookedNext,
    newBookedNext,
    additionalSeatsNeededOnTarget: safeNextSeats,
    exceedsCapacity,
    targetRemainingBeforeEdit,
  };
}

export function validateAdminRegistrationEdit(
  original: Pick<RegistrationRecord, 'serviceId' | 'seatCount'>,
  input: AdminRegistrationEditInput,
  quotas: Record<ServiceId, ServiceQuotaState>
): { valid: boolean; errors: ValidationErrors; sanitized?: SanitizedAdminEditPayload } {
  const errors: ValidationErrors = {};

  const fullName = input.fullName.trim();
  const email = normalizeEmail(input.email);
  const phone = input.phone.trim();
  const seatCount = Number(input.seatCount);

  if (fullName.length < 2) {
    errors.fullName = 'Nama lengkap wajib diisi (minimal 2 karakter).';
  } else if (fullName.length > 120) {
    errors.fullName = 'Nama lengkap maksimal 120 karakter.';
  }

  if (email && (email.length < 5 || email.length > 150 || !EMAIL_REGEX.test(email))) {
    errors.email = 'Format alamat email tidak valid. Contoh: nama@email.com';
  }

  const phoneError = validatePhoneInput(phone);
  if (phoneError) {
    errors.phone = phoneError;
  }

  if (input.serviceId !== 'pagi' && input.serviceId !== 'sore') {
    errors.serviceId = 'Pilih 1 sesi ibadah Natal (Pagi atau Sore).';
  }

  if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > EVENT_INFO.maxSeatsPerRegistration) {
    errors.seatCount = `Jumlah orang harus antara 1 sampai ${EVENT_INFO.maxSeatsPerRegistration} orang.`;
  }

  const requiredCompanions = Number.isInteger(seatCount) && seatCount > 1 ? seatCount - 1 : 0;
  const sanitizedCompanions: string[] = [];

  if (requiredCompanions > 0) {
    const companionErrors: Record<number, string> = {};
    for (let i = 0; i < requiredCompanions; i += 1) {
      const name = (input.companions[i] ?? '').trim();
      if (name.length < 2) {
        companionErrors[i] = `Nama lengkap pendamping ke-${i + 1} wajib diisi.`;
      } else if (name.length > 120) {
        companionErrors[i] = `Nama pendamping ke-${i + 1} maksimal 120 karakter.`;
      } else if (name === '-' || name === '--') {
        companionErrors[i] = `Tuliskan nama asli pendamping ke-${i + 1} (bukan tanda strip).`;
      } else {
        sanitizedCompanions.push(name);
      }
    }
    const intraDuplicates = findIntraFormDuplicateNames(
      fullName,
      input.companions.slice(0, requiredCompanions)
    );
    for (const [idxStr, msg] of Object.entries(intraDuplicates)) {
      const idx = Number(idxStr);
      if (!companionErrors[idx]) {
        companionErrors[idx] = msg;
      }
    }
    if (Object.keys(companionErrors).length > 0) {
      errors.companions = companionErrors;
    }
  }

  if ((input.serviceId === 'pagi' || input.serviceId === 'sore') && Number.isInteger(seatCount) && seatCount >= 1) {
    const quotaDelta = computeAdminQuotaAdjustments(
      original.serviceId,
      original.seatCount,
      input.serviceId,
      seatCount,
      quotas
    );
    if (quotaDelta.exceedsCapacity) {
      if (quotaDelta.sameSession) {
        errors.seatCount = `Sisa kuota pada sesi ini tinggal ${quotaDelta.targetRemainingBeforeEdit} kursi (maksimal total ${original.seatCount + quotaDelta.targetRemainingBeforeEdit} orang untuk peserta ini).`;
      } else {
        errors.serviceId = `Sisa kuota pada sesi tujuan tinggal ${quotaDelta.targetRemainingBeforeEdit} kursi (tidak cukup untuk ${seatCount} orang).`;
      }
    }
  }

  const hasErrors =
    Boolean(errors.fullName) ||
    Boolean(errors.email) ||
    Boolean(errors.phone) ||
    Boolean(errors.serviceId) ||
    Boolean(errors.seatCount) ||
    Boolean(errors.general) ||
    Boolean(errors.companions && Object.keys(errors.companions).length > 0);

  if (hasErrors) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    sanitized: {
      fullName,
      email,
      phone,
      serviceId: input.serviceId,
      seatCount,
      companions: sanitizedCompanions,
      checkedIn: Boolean(input.checkedIn),
    },
  };
}

// Spreadsheet apps evaluate cells starting with these characters as formulas,
// so registrant-supplied text like "=HYPERLINK(...)" could run when the CSV is
// opened. A leading apostrophe forces the cell to be read as plain text.
const FORMULA_TRIGGER_REGEX = /^[=+\-@\t\r]/;

export function neutralizeSpreadsheetFormula(value: string): string {
  return FORMULA_TRIGGER_REGEX.test(value) ? `'${value}` : value;
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildRegistrationCsv(records: RegistrationRecord[]): string {
  const headers = [
    'Kode Tiket',
    'Waktu Daftar',
    'Nama Lengkap',
    'Email',
    'No. WhatsApp',
    'Sesi Ibadah',
    'Jumlah Kursi',
    'Nama Anggota Rombongan',
    'Status Check-In',
  ];

  const rows = records.map((rec) => {
    const sessionLabel = rec.serviceId === 'pagi' ? 'Sesi 1 (Pagi - 08.00 WIB)' : 'Sesi 2 (Sore - 17.00 WIB)';
    const dateStr = rec.createdAtMs ? new Date(rec.createdAtMs).toLocaleString('id-ID') : '-';
    const displayEmail = hasRealEmail(rec.email) ? neutralizeSpreadsheetFormula(rec.email) : '-';
    const displayPhone = hasRealPhone(rec.phone) ? rec.phone : '-';
    return [
      rec.ticketCode,
      dateStr,
      neutralizeSpreadsheetFormula(rec.fullName),
      displayEmail,
      displayPhone,
      sessionLabel,
      rec.seatCount,
      rec.companions.length > 0 ? neutralizeSpreadsheetFormula(rec.companions.join('; ')) : '-',
      rec.checkedIn ? 'Sudah Hadir' : 'Belum Hadir',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function formatSheetRange(sheetTitle: string, cellRange: string): string {
  const escapedTitle = sheetTitle.replace(/'/g, "''");
  return `'${escapedTitle}'!${cellRange}`;
}

export function buildGoogleSheetValues(records: RegistrationRecord[]): (string | number)[][] {
  const headers: string[] = [
    'No.',
    'Kode Tiket',
    'Waktu Daftar',
    'Nama Pendaftar',
    'Alamat Email',
    'No. WhatsApp',
    'Sesi Ibadah',
    'Jumlah Kursi',
    'Nama Anggota Rombongan',
    'Status Check-In',
  ];

  const rows = records.map((rec, index) => {
    const sessionLabel =
      rec.serviceId === 'pagi' ? 'Sesi 1 (Pagi - 08.00 WIB)' : 'Sesi 2 (Sore - 17.00 WIB)';
    const dateStr = rec.createdAtMs
      ? new Date(rec.createdAtMs).toLocaleString('id-ID', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : '-';

    return [
      index + 1,
      rec.ticketCode,
      dateStr,
      rec.fullName,
      hasRealEmail(rec.email) ? rec.email : '',
      // Written with valueInputOption=RAW, so the phone stays text (leading
      // zero kept) and names are never evaluated as formulas.
      hasRealPhone(rec.phone) ? rec.phone : '',
      sessionLabel,
      rec.seatCount,
      rec.companions.length > 0 ? rec.companions.join(', ') : '-',
      rec.checkedIn ? 'Sudah Hadir' : 'Belum Hadir',
    ];
  });

  return [headers, ...rows];
}

export function buildTicketQrPayload(ticketCode: string): string {
  return ticketCode.trim().toUpperCase();
}

const EMBEDDED_TICKET_REGEX = /MRN-[A-Z0-9]{6}/;
const FALLBACK_CODE_REGEX = /^[A-Z0-9-]{4,24}$/;

export function parseScannedTicketCode(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  const embeddedMatch = upper.match(EMBEDDED_TICKET_REGEX);
  if (embeddedMatch) {
    return embeddedMatch[0];
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { ticketCode?: unknown; code?: unknown };
      const candidate =
        typeof parsed.ticketCode === 'string'
          ? parsed.ticketCode
          : typeof parsed.code === 'string'
            ? parsed.code
            : '';
      const cleaned = candidate.trim().toUpperCase();
      if (FALLBACK_CODE_REGEX.test(cleaned)) {
        return cleaned;
      }
    } catch {
      // Ignore malformed JSON and fall through
    }
  }

  if (FALLBACK_CODE_REGEX.test(upper)) {
    return upper;
  }

  return null;
}

export function findRegistrationByTicketCode(
  records: RegistrationRecord[],
  rawCode: string
): RegistrationRecord | null {
  const normalizedCode = parseScannedTicketCode(rawCode);
  if (!normalizedCode) return null;

  return (
    records.find((rec) => rec.ticketCode.trim().toUpperCase() === normalizedCode) ?? null
  );
}

