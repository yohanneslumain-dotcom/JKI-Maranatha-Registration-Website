import { auth } from '../firebase';
import { RegistrationRecord } from '../utils/registrationValidation';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected';

export interface WhatsAppBotStatus {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  botPhone: string | null;
  botName: string | null;
  lastError: string | null;
  updatedAtMs: number;
}

export class WhatsAppServerUnavailableError extends Error {
  constructor(
    message = 'Layanan Bot WhatsApp membutuhkan server Node.js aktif (AI Studio, komputer lokal, atau VPS/Railway/Render) dan tidak dapat berjalan di hosting statis seperti Vercel.'
  ) {
    super(message);
    this.name = 'WhatsAppServerUnavailableError';
  }
}

export class WhatsAppBotNotConnectedError extends Error {
  constructor(
    message = 'Bot WhatsApp belum terhubung. Klik "Hubungkan Bot WA" lalu scan QR melalui WhatsApp Perangkat Tertaut.'
  ) {
    super(message);
    this.name = 'WhatsAppBotNotConnectedError';
  }
}

async function getAdminBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi login panitia berakhir. Silakan masuk kembali ke Portal Panitia.');
  }
  return user.getIdToken();
}

async function requestWhatsAppApi<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const idToken = await getAdminBearerToken();

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new WhatsAppServerUnavailableError();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new WhatsAppServerUnavailableError();
  }

  const body = (await res.json()) as { error?: string } & T;

  if (!res.ok) {
    if (res.status === 409) {
      throw new WhatsAppBotNotConnectedError(body.error);
    }
    throw new Error(body.error || `Permintaan gagal (HTTP ${res.status}).`);
  }

  return body;
}

export function getWhatsAppBotStatus(): Promise<WhatsAppBotStatus> {
  return requestWhatsAppApi<WhatsAppBotStatus>('/api/whatsapp/status', {
    method: 'GET',
  });
}

export function connectWhatsAppBot(): Promise<WhatsAppBotStatus> {
  return requestWhatsAppApi<WhatsAppBotStatus>('/api/whatsapp/connect', {
    method: 'POST',
  });
}

export function disconnectWhatsAppBot(): Promise<WhatsAppBotStatus> {
  return requestWhatsAppApi<WhatsAppBotStatus>('/api/whatsapp/disconnect', {
    method: 'POST',
  });
}

export function sendQrTicketWhatsApp(
  record: RegistrationRecord
): Promise<{ ok: boolean; jid: string; messageId: string | null }> {
  return requestWhatsAppApi<{ ok: boolean; jid: string; messageId: string | null }>(
    '/api/whatsapp/send-ticket',
    {
      method: 'POST',
      body: JSON.stringify({
        fullName: record.fullName,
        phone: record.phone,
        serviceId: record.serviceId,
        seatCount: record.seatCount,
        companions: record.companions,
        ticketCode: record.ticketCode,
      }),
    }
  );
}
