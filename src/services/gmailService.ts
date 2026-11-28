import QRCode from 'qrcode';
import { EVENT_INFO, SERVICES } from '../constants/eventConfig';
import {
  buildTicketQrPayload,
  RegistrationRecord,
} from '../utils/registrationValidation';

export class GmailAuthError extends Error {
  constructor(
    message = 'Sesi izin Gmail berakhir atau belum dicentang. Silakan masuk ulang dengan Google dan pastikan izin kirim email dicentang.'
  ) {
    super(message);
    this.name = 'GmailAuthError';
  }
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function encodeBase64Url(text: string): string {
  return utf8ToBase64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeRfc2047Utf8(text: string): string {
  return `=?UTF-8?B?${utf8ToBase64(sanitizeHeaderValue(text))}?=`;
}

function wrapBase64Lines(base64: string, width = 76): string {
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += width) {
    lines.push(base64.slice(i, i + width));
  }
  return lines.join('\r\n');
}

export function buildQrTicketMimeMessage(
  record: RegistrationRecord,
  qrPngBase64: string,
  fromEmail?: string | null
): string {
  const service = SERVICES[record.serviceId];
  const safeTo = sanitizeHeaderValue(record.email);
  const safeFrom = fromEmail ? sanitizeHeaderValue(fromEmail) : '';
  const subjectText = `E-Tiket QR ${EVENT_INFO.eventTitle} · ${record.ticketCode}`;

  const relatedBoundary = `rel_${record.ticketCode}_mrn`;
  const altBoundary = `alt_${record.ticketCode}_mrn`;

  const companionsText =
    record.companions.length > 0
      ? `Anggota Rombongan: ${record.companions.join(', ')}\n`
      : '';

  const plainBody = [
    `Shalom ${record.fullName},`,
    '',
    `Berikut adalah E-Tiket QR Code resmi Anda untuk ${EVENT_INFO.eventTitle} (${EVENT_INFO.churchName}).`,
    '',
    `Kode Tiket: ${record.ticketCode}`,
    `Nama Pendaftar: ${record.fullName}`,
    `Sesi Ibadah: ${service.title} (${service.timeLabel})`,
    `Tanggal: ${EVENT_INFO.dateDisplay}`,
    `Lokasi: ${EVENT_INFO.venueDisplay}`,
    `Jumlah Kursi: ${record.seatCount} kursi`,
    companionsText.trimEnd(),
    '',
    `Mohon hadir paling lambat 15 menit sebelum ibadah dimulai (${service.doorsOpenLabel}) dan tunjukkan QR Code pada email ini kepada usher di pintu masuk Main Hall.`,
    '',
    `Tuhan Yesus memberkati.`,
    `${EVENT_INFO.churchName}`,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\r\n');

  const companionsHtml =
    record.companions.length > 0
      ? `<tr>
          <td style="padding:10px 0;color:#78716C;border-top:1px solid #ECE7DE;vertical-align:top;">Pendamping</td>
          <td style="padding:10px 0;color:#1C1917;font-weight:600;text-align:right;border-top:1px solid #ECE7DE;">${escapeHtml(record.companions.join(', '))}</td>
        </tr>`
      : '';

  const htmlBody = `<!DOCTYPE html>
<html lang="id">
<body style="margin:0;padding:0;background-color:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1C1917;">
  <div style="max-width:560px;margin:24px auto;background:#FFFFFF;border:1px solid #D6CEBE;border-radius:12px;overflow:hidden;">
    <div style="background:#14362A;color:#FAF8F4;padding:24px 28px;">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:0.08em;color:#D6D3D1;text-transform:uppercase;">${escapeHtml(EVENT_INFO.churchName)}</p>
      <h1 style="margin:0;font-size:22px;font-weight:600;font-family:Georgia,serif;">${escapeHtml(service.title)}</h1>
      <p style="margin:6px 0 0;font-size:13px;color:#E7E5E4;">${escapeHtml(EVENT_INFO.dateDisplay)} · Pukul ${escapeHtml(service.timeLabel)}</p>
    </div>

    <div style="padding:24px 28px;">
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">
        Shalom <strong>${escapeHtml(record.fullName)}</strong>, terima kasih telah mendaftar untuk beribadah bersama keluarga besar ${escapeHtml(EVENT_INFO.churchName)}. Simpan email ini dan tunjukkan QR Code di bawah kepada usher saat tiba di pintu masuk.
      </p>

      <div style="text-align:center;padding:20px;background:#FAF8F4;border:1px solid #E6DFD3;border-radius:10px;margin-bottom:20px;">
        <img src="cid:qr-ticket" width="210" height="210" alt="QR Code Tiket ${escapeHtml(record.ticketCode)}" style="display:block;margin:0 auto 12px;border:1px solid #D6CEBE;border-radius:8px;background:#FFFFFF;padding:8px;" />
        <p style="margin:0;font-size:11px;color:#78716C;text-transform:uppercase;letter-spacing:0.1em;">Kode Registrasi</p>
        <p style="margin:4px 0 0;font-family:monospace;font-size:20px;font-weight:700;color:#14362A;letter-spacing:0.08em;">${escapeHtml(record.ticketCode)}</p>
      </div>

      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <tr>
          <td style="padding:10px 0;color:#78716C;">Nama Pendaftar</td>
          <td style="padding:10px 0;color:#1C1917;font-weight:600;text-align:right;">${escapeHtml(record.fullName)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;color:#78716C;border-top:1px solid #ECE7DE;">Sesi Ibadah</td>
          <td style="padding:10px 0;color:#1C1917;font-weight:600;text-align:right;border-top:1px solid #ECE7DE;">${escapeHtml(service.shortLabel)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;color:#78716C;border-top:1px solid #ECE7DE;">Lokasi</td>
          <td style="padding:10px 0;color:#1C1917;text-align:right;border-top:1px solid #ECE7DE;">${escapeHtml(EVENT_INFO.venueDisplay)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;color:#78716C;border-top:1px solid #ECE7DE;">Total Kursi</td>
          <td style="padding:10px 0;color:#14362A;font-weight:700;text-align:right;border-top:1px solid #ECE7DE;">${record.seatCount} Kursi</td>
        </tr>
        ${companionsHtml}
      </table>

      <div style="margin-top:20px;padding-top:14px;border-top:1px solid #ECE7DE;font-size:12px;color:#57534E;line-height:1.6;">
        <strong>Catatan Kehadiran:</strong> Harap hadir paling lambat 15 menit sebelum ibadah dimulai (${escapeHtml(service.doorsOpenLabel)}). ${
          record.seatCount > 1
            ? 'Seluruh anggota rombongan wajib datang dan masuk bersamaan saat QR Code dipindai oleh usher.'
            : 'Tunjukkan QR Code di atas kepada usher di pintu masuk Main Hall.'
        }
      </div>
    </div>
  </div>
</body>
</html>`;

  const headers = [
    safeFrom ? `From: ${encodeRfc2047Utf8(EVENT_INFO.churchName)} <${safeFrom}>` : null,
    `To: <${safeTo}>`,
    `Subject: ${encodeRfc2047Utf8(subjectText)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${relatedBoundary}"`,
  ].filter(Boolean);

  const cleanPngBase64 = qrPngBase64.replace(/^data:image\/png;base64,/, '').replace(/\s+/g, '');
  const safeFilename = `qr-${record.ticketCode.replace(/[^A-Za-z0-9_-]/g, '')}.png`;

  const parts = [
    ...headers,
    '',
    `--${relatedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64Lines(utf8ToBase64(plainBody)),
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64Lines(utf8ToBase64(htmlBody)),
    '',
    `--${altBoundary}--`,
    '',
    `--${relatedBoundary}`,
    `Content-Type: image/png; name="${safeFilename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: inline; filename="${safeFilename}"`,
    'Content-ID: <qr-ticket>',
    '',
    wrapBase64Lines(cleanPngBase64),
    '',
    `--${relatedBoundary}--`,
  ];

  return parts.join('\r\n');
}

async function parseGmailError(res: Response): Promise<{ message: string; reason: string }> {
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
    // ignore json parse error
  }
  return { message: `Gagal mengirim email melalui Gmail (HTTP ${res.status}).`, reason: '' };
}

export async function sendQrTicketEmail(
  accessToken: string,
  record: RegistrationRecord,
  fromEmail?: string | null
): Promise<void> {
  const qrDataUrl = await QRCode.toDataURL(buildTicketQrPayload(record.ticketCode), {
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#14362A',
      light: '#FFFFFF',
    },
  });

  const mimeMessage = buildQrTicketMimeMessage(record, qrDataUrl, fromEmail);
  const raw = encodeBase64Url(mimeMessage);

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (res.status === 401) {
    throw new GmailAuthError();
  }

  if (!res.ok) {
    const { message, reason } = await parseGmailError(res);
    if (res.status === 403) {
      if (
        reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
        message.toLowerCase().includes('insufficient authentication scopes') ||
        message.toLowerCase().includes('insufficient permission')
      ) {
        throw new GmailAuthError(
          'Izin kirim Gmail belum dicentang saat masuk dengan Google. Klik "Ganti Akun Google" lalu pastikan kotak izin mengirim email via Gmail dicentang.'
        );
      }
      throw new Error(`Gmail menolak pengiriman (403): ${message}`);
    }
    throw new Error(message);
  }
}

