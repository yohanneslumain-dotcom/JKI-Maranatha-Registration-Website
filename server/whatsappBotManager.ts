import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  buildWhatsAppTicketCaption,
  type NormalizedWhatsAppPhone,
  type WhatsAppTicketPayload,
} from '../src/utils/whatsappFormatting.ts';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected';

export interface WhatsAppBotStatusSnapshot {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  botPhone: string | null;
  botName: string | null;
  lastError: string | null;
  updatedAtMs: number;
}

const AUTH_SESSION_DIR = path.resolve(process.cwd(), '.wa-session');
const AUTH_CREDS_FILE = path.resolve(AUTH_SESSION_DIR, 'creds.json');
const silentLogger = pino({ level: 'silent' });

class WhatsAppBotManager {
  private socket: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private botPhone: string | null = null;
  private botName: string | null = null;
  private lastError: string | null = null;
  private updatedAtMs: number = Date.now();
  private connectPromise: Promise<WhatsAppBotStatusSnapshot> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private manualDisconnect = false;
  private reconnectAttempts = 0;

  private updateState(partial: Partial<WhatsAppBotStatusSnapshot>) {
    if (partial.status !== undefined) this.status = partial.status;
    if (partial.qrDataUrl !== undefined) this.qrDataUrl = partial.qrDataUrl;
    if (partial.botPhone !== undefined) this.botPhone = partial.botPhone;
    if (partial.botName !== undefined) this.botName = partial.botName;
    if (partial.lastError !== undefined) this.lastError = partial.lastError;
    this.updatedAtMs = Date.now();
  }

  public getStatus(): WhatsAppBotStatusSnapshot {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      botPhone: this.botPhone,
      botName: this.botName,
      lastError: this.lastError,
      updatedAtMs: this.updatedAtMs,
    };
  }

  public async restoreExistingSessionIfPresent(): Promise<void> {
    try {
      await fs.access(AUTH_CREDS_FILE);
      await this.connect();
    } catch {
      // No saved WhatsApp bot session yet; stay cleanly disconnected until panitia pairs.
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async purgeSessionFiles() {
    if (!AUTH_SESSION_DIR.startsWith(process.cwd() + path.sep)) {
      return;
    }
    await fs.rm(AUTH_SESSION_DIR, { recursive: true, force: true });
  }

  public async connect(): Promise<WhatsAppBotStatusSnapshot> {
    if (this.status === 'connected' && this.socket) {
      return this.getStatus();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.manualDisconnect = false;
    this.clearReconnectTimer();

    this.connectPromise = this.startSocket().finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  private async startSocket(): Promise<WhatsAppBotStatusSnapshot> {
    if (this.socket) {
      try {
        this.socket.end(undefined);
      } catch {
        // Ignore cleanup errors on stale socket
      }
      this.socket = null;
    }

    this.updateState({
      status: 'connecting',
      qrDataUrl: null,
      lastError: null,
    });

    await fs.mkdir(AUTH_SESSION_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_SESSION_DIR);

    let waVersion: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      waVersion = latest.version;
    } catch {
      // Fall back to Baileys default bundled version if version lookup fails offline
    }

    const sock = makeWASocket({
      auth: state,
      version: waVersion,
      logger: silentLogger,
      browser: Browsers.ubuntu('Chrome'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      connectTimeoutMs: 30_000,
    });

    this.socket = sock;

    sock.ev.on('creds.update', () => {
      void saveCreds();
    });

    sock.ev.on('connection.update', async (update) => {
      if (this.socket !== sock) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const qrDataUrl = await QRCode.toDataURL(qr, {
            width: 300,
            margin: 2,
            color: {
              dark: '#14362A',
              light: '#FFFFFF',
            },
          });
          this.updateState({
            status: 'qr_ready',
            qrDataUrl,
            lastError: null,
          });
        } catch {
          this.updateState({
            lastError: 'Gagal membuat gambar QR pairing WhatsApp.',
          });
        }
      }

      if (connection === 'open') {
        this.reconnectAttempts = 0;
        const rawId = sock.user?.id || '';
        const digits = rawId.split(':')[0]?.split('@')[0] || '';
        this.updateState({
          status: 'connected',
          qrDataUrl: null,
          botPhone: digits ? `+${digits}` : null,
          botName: sock.user?.name || 'Bot WA Panitia',
          lastError: null,
        });
      }

      if (connection === 'close') {
        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode;

        const isLoggedOut =
          statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.forbidden;
        const isBadSession = statusCode === DisconnectReason.badSession;

        this.socket = null;

        if (this.manualDisconnect) {
          this.updateState({
            status: 'disconnected',
            qrDataUrl: null,
            botPhone: null,
            botName: null,
          });
          return;
        }

        if (isLoggedOut || isBadSession) {
          await this.purgeSessionFiles();
          this.updateState({
            status: 'disconnected',
            qrDataUrl: null,
            botPhone: null,
            botName: null,
            lastError: isLoggedOut
              ? 'Sesi bot WhatsApp diputuskan dari perangkat. Klik Hubungkan Bot WA lalu scan QR ulang.'
              : 'Sesi WhatsApp tidak valid. Silakan scan QR tautan perangkat kembali.',
          });
          return;
        }

        const shouldAutoReconnect =
          statusCode === DisconnectReason.restartRequired ||
          this.reconnectAttempts < 4;

        if (shouldAutoReconnect) {
          this.reconnectAttempts += 1;
          const delayMs = statusCode === DisconnectReason.restartRequired ? 1000 : 2500;
          this.updateState({
            status: 'connecting',
            qrDataUrl: null,
          });
          this.clearReconnectTimer();
          this.reconnectTimer = setTimeout(() => {
            void this.connect().catch(() => {
              this.updateState({
                status: 'disconnected',
                lastError: 'Koneksi ke server WhatsApp terputus. Coba hubungkan ulang.',
              });
            });
          }, delayMs);
        } else {
          this.updateState({
            status: 'disconnected',
            qrDataUrl: null,
            lastError: 'Koneksi bot WhatsApp terputus. Klik Hubungkan Bot WA untuk mencoba lagi.',
          });
        }
      }
    });

    return this.getStatus();
  }

  public async disconnect(): Promise<WhatsAppBotStatusSnapshot> {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;

    const current = this.socket;
    this.socket = null;

    if (current) {
      try {
        await current.logout();
      } catch {
        // Socket may not be fully logged in yet
      }
      try {
        current.end(undefined);
      } catch {
        // Ignore end errors
      }
    }

    await this.purgeSessionFiles();

    this.updateState({
      status: 'disconnected',
      qrDataUrl: null,
      botPhone: null,
      botName: null,
      lastError: null,
    });

    return this.getStatus();
  }

  public async sendTicketQr(
    ticket: WhatsAppTicketPayload,
    phone: NormalizedWhatsAppPhone
  ): Promise<{ jid: string; messageId: string | null }> {
    if (this.status !== 'connected' || !this.socket) {
      throw new Error(
        'Bot WhatsApp belum terhubung. Hubungkan & scan QR Perangkat Tertaut terlebih dahulu.'
      );
    }

    let targetJid = phone.jid;

    try {
      const lookup = await this.socket.onWhatsApp(phone.digits);
      if (Array.isArray(lookup) && lookup.length > 0) {
        const entry = lookup[0];
        if (entry && entry.exists === false) {
          throw new Error(`Nomor ${phone.display} tidak terdaftar di WhatsApp.`);
        }
        if (entry?.jid) {
          targetJid = entry.jid;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('tidak terdaftar di WhatsApp')) {
        throw err;
      }
      // If onWhatsApp lookup fails transiently, continue trying direct JID send
    }

    const qrPngBuffer = await QRCode.toBuffer(ticket.ticketCode, {
      type: 'png',
      width: 420,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#14362A',
        light: '#FFFFFF',
      },
    });

    const caption = buildWhatsAppTicketCaption(ticket);
    const sent = await this.socket.sendMessage(targetJid, {
      image: qrPngBuffer,
      mimetype: 'image/png',
      caption,
    });

    return {
      jid: targetJid,
      messageId: sent?.key?.id ?? null,
    };
  }
}

export const whatsappBotManager = new WhatsAppBotManager();
