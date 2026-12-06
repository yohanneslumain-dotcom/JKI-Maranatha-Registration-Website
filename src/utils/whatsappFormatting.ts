export type WhatsAppServiceId = 'pagi' | 'sore';

export interface WhatsAppTicketPayload {
  fullName: string;
  phone: string;
  serviceId: WhatsAppServiceId;
  seatCount: number;
  companions: string[];
  ticketCode: string;
}

export interface NormalizedWhatsAppPhone {
  digits: string;
  jid: string;
  display: string;
}

const SERVICE_META: Record<
  WhatsAppServiceId,
  { title: string; timeLabel: string; doorsOpenLabel: string }
> = {
  pagi: {
    title: 'Ibadah Natal Sesi Pagi',
    timeLabel: '08.00 WIB',
    doorsOpenLabel: 'Pintu dibuka 07.30 WIB',
  },
  sore: {
    title: 'Ibadah Natal Sesi Sore',
    timeLabel: '17.00 WIB',
    doorsOpenLabel: 'Pintu dibuka 16.30 WIB',
  },
};

const TICKET_CODE_REGEX = /^MRN-[A-Z0-9]{6}$/;

/**
 * Normalizes Indonesian & international phone strings into a clean WhatsApp JID.
 * Returns null if the input cannot form a valid 9-15 digit phone number.
 */
export function normalizeWhatsAppPhone(rawPhone: string): NormalizedWhatsAppPhone | null {
  if (typeof rawPhone !== 'string') return null;

  const stripped = rawPhone.trim().replace(/[\s\-().]/g, '');
  if (!stripped) return null;

  let digits = stripped.startsWith('+') ? stripped.slice(1) : stripped;
  if (!/^\d+$/.test(digits) || /^0+$/.test(digits)) return null;

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8') && digits.length >= 8 && digits.length <= 13) {
    digits = `62${digits}`;
  }

  if (digits.length < 9 || digits.length > 15) {
    return null;
  }

  return {
    digits,
    jid: `${digits}@s.whatsapp.net`,
    display: `+${digits}`,
  };
}

export function buildWhatsAppTicketCaption(ticket: {
  fullName: string;
  ticketCode: string;
  serviceId: WhatsAppServiceId;
  seatCount: number;
  companions: string[];
}): string {
  const service = SERVICE_META[ticket.serviceId];
  const companionsLine =
    ticket.companions.length > 0
      ? `👥 *Pendamping:* ${ticket.companions.join(', ')}`
      : null;

  const groupNote =
    ticket.seatCount > 1
      ? 'Seluruh anggota rombongan wajib datang dan masuk bersamaan saat QR Code dipindai oleh usher.'
      : 'Tunjukkan gambar QR Code ini kepada usher saat tiba di pintu masuk Main Hall.';

  return [
    `Shalom *${ticket.fullName}*,`,
    '',
    'Berikut adalah *E-Tiket QR Code* resmi Anda untuk *Ibadah Natal JKI Maranatha*:',
    '',
    `🎫 *Kode Tiket:* \`${ticket.ticketCode}\``,
    `⛪ *Sesi Ibadah:* ${service.title} (${service.timeLabel})`,
    '📅 *Tanggal:* Minggu, 27 Desember 2026',
    '📍 *Lokasi:* Main Hall Gereja JKI Maranatha',
    `💺 *Jumlah Kursi:* ${ticket.seatCount} kursi`,
    companionsLine,
    '',
    `Mohon hadir paling lambat 15 menit sebelum ibadah dimulai (${service.doorsOpenLabel}). ${groupNote}`,
    '',
    'Tuhan Yesus memberkati. ✨',
    '_Panitia Ibadah Natal JKI Maranatha_',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export function validateWhatsAppTicketPayload(
  raw: unknown
):
  | { valid: true; data: WhatsAppTicketPayload; phone: NormalizedWhatsAppPhone }
  | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Data tiket tidak valid.' };
  }

  const record = raw as Record<string, unknown>;
  const fullName = typeof record.fullName === 'string' ? record.fullName.trim() : '';
  const phoneRaw = typeof record.phone === 'string' ? record.phone.trim() : '';
  const serviceId = record.serviceId;
  const seatCount = Number(record.seatCount);
  const ticketCode =
    typeof record.ticketCode === 'string' ? record.ticketCode.trim().toUpperCase() : '';

  if (fullName.length < 2 || fullName.length > 120) {
    return { valid: false, error: 'Nama pendaftar tidak valid (2–120 karakter).' };
  }

  const normalizedPhone = normalizeWhatsAppPhone(phoneRaw);
  if (!normalizedPhone) {
    return { valid: false, error: `Nomor WhatsApp "${phoneRaw || '-'}" tidak valid.` };
  }

  if (serviceId !== 'pagi' && serviceId !== 'sore') {
    return { valid: false, error: 'Sesi ibadah harus "pagi" atau "sore".' };
  }

  if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > 5) {
    return { valid: false, error: 'Jumlah kursi harus antara 1 sampai 5.' };
  }

  if (!TICKET_CODE_REGEX.test(ticketCode)) {
    return { valid: false, error: 'Format kode tiket tidak valid.' };
  }

  const companionsRaw = Array.isArray(record.companions) ? record.companions : [];
  if (companionsRaw.length > 4) {
    return { valid: false, error: 'Jumlah pendamping maksimal 4 orang.' };
  }

  const companions: string[] = [];
  for (const item of companionsRaw) {
    if (typeof item !== 'string') {
      return { valid: false, error: 'Format daftar pendamping tidak valid.' };
    }
    const clean = item.trim();
    if (clean.length > 120) {
      return { valid: false, error: 'Nama pendamping maksimal 120 karakter.' };
    }
    if (clean.length > 0) {
      companions.push(clean);
    }
  }

  return {
    valid: true,
    data: {
      fullName,
      phone: phoneRaw,
      serviceId,
      seatCount,
      companions,
      ticketCode,
    },
    phone: normalizedPhone,
  };
}
