import 'dotenv/config';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  AuthVerificationError,
  verifyAdminRequest,
} from './server/firebaseJwtVerifier.ts';
import { googleSheetSyncWorker } from './server/googleSheetSyncWorker.ts';
import { nameRegistryStore } from './server/nameRegistryStore.ts';
import { whatsappBotManager } from './server/whatsappBotManager.ts';
import { validateWhatsAppTicketPayload } from './src/utils/whatsappFormatting.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function getAllowedHosts(req: Request): Set<string> {
  const hosts = new Set<string>();
  const forwardedHost = req.get('x-forwarded-host');
  const host = req.get('host');
  if (forwardedHost) {
    hosts.add(forwardedHost.split(',')[0].trim().toLowerCase());
  }
  if (host) {
    hosts.add(host.trim().toLowerCase());
  }
  if (process.env.APP_URL) {
    try {
      hosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return hosts;
}

function rejectCrossOriginApiRequests(req: Request, res: Response, next: NextFunction) {
  const originHeader = req.get('origin');
  if (!originHeader) {
    next();
    return;
  }

  try {
    if (originHeader === 'null') {
      next();
      return;
    }
    const originHost = new URL(originHeader).host.toLowerCase();
    const allowedHosts = getAllowedHosts(req);
    const isTrustedPreviewOrigin =
      originHost.endsWith('.run.app') ||
      originHost.startsWith('localhost:') ||
      originHost.startsWith('127.0.0.1:');
    if (!allowedHosts.has(originHost) && !isTrustedPreviewOrigin) {
      res.status(403).json({
        error: 'Permintaan lintas domain tidak diizinkan.',
      });
      return;
    }
    next();
  } catch {
    res.status(403).json({
      error: 'Header Origin tidak valid.',
    });
  }
}

async function requireCommitteeAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    await verifyAdminRequest(req);
    next();
  } catch (err) {
    if (err instanceof AuthVerificationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(401).json({ error: 'Autentikasi panitia tidak valid.' });
  }
}

async function bootstrapServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const waRouter = express.Router();
  waRouter.use(rejectCrossOriginApiRequests);
  waRouter.use((req, res, next) => {
    void requireCommitteeAdmin(req, res, next);
  });

  waRouter.get('/status', (_req: Request, res: Response) => {
    res.json(whatsappBotManager.getStatus());
  });

  waRouter.post('/connect', async (_req: Request, res: Response) => {
    try {
      const snapshot = await whatsappBotManager.connect();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memulai koneksi bot WhatsApp.',
      });
    }
  });

  waRouter.post('/disconnect', async (_req: Request, res: Response) => {
    try {
      const snapshot = await whatsappBotManager.disconnect();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memutuskan sesi bot WhatsApp.',
      });
    }
  });

  waRouter.post('/send-ticket', async (req: Request, res: Response) => {
    const validation = validateWhatsAppTicketPayload(req.body);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const currentStatus = whatsappBotManager.getStatus();
    if (currentStatus.status !== 'connected') {
      res.status(409).json({
        error:
          'Bot WhatsApp belum terhubung. Klik "Hubungkan Bot WA" lalu scan QR lewat WhatsApp Perangkat Tertaut.',
      });
      return;
    }

    try {
      const result = await whatsappBotManager.sendTicketQr(
        validation.data,
        validation.phone
      );
      res.json({
        ok: true,
        jid: result.jid,
        messageId: result.messageId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim pesan WhatsApp.';
      const status = message.includes('tidak terdaftar di WhatsApp') ? 422 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.use('/api/whatsapp', waRouter);

  const sheetsRouter = express.Router();
  sheetsRouter.use(rejectCrossOriginApiRequests);
  sheetsRouter.use((req, res, next) => {
    void requireCommitteeAdmin(req, res, next);
  });

  sheetsRouter.get('/sync-status', (_req: Request, res: Response) => {
    res.json(googleSheetSyncWorker.getStatus());
  });

  sheetsRouter.post('/sync-now', async (_req: Request, res: Response) => {
    try {
      const snapshot = await googleSheetSyncWorker.syncNow();
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menarik data terbaru dari Google Sheet.',
      });
    }
  });

  sheetsRouter.get('/raw-rows', async (_req: Request, res: Response) => {
    try {
      const rows = await googleSheetSyncWorker.fetchRawSheetRows();
      res.json({ rows });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal membaca isi Google Sheet.',
      });
    }
  });

  sheetsRouter.post('/mark-deleted', async (req: Request, res: Response) => {
    try {
      const body = req.body as { emailHashes?: unknown };
      const rawHashes = Array.isArray(body?.emailHashes) ? body.emailHashes.slice(0, 200) : [];
      const emailHashes = rawHashes.filter((h): h is string => typeof h === 'string');
      const totalSuppressed = await googleSheetSyncWorker.suppressDeletedHashes(emailHashes);
      res.json({ ok: true, totalSuppressed });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mencatat penghapusan pada sinkronisasi server.',
      });
    }
  });

  app.use('/api/sheets', sheetsRouter);

  const registrationNamesRouter = express.Router();
  registrationNamesRouter.use(rejectCrossOriginApiRequests);

  registrationNamesRouter.post('/check-names', async (req: Request, res: Response) => {
    const body = req.body as { fullName?: unknown; companions?: unknown; phone?: unknown };
    const fullName = typeof body?.fullName === 'string' ? body.fullName.slice(0, 120) : '';
    const rawCompanions = Array.isArray(body?.companions) ? body.companions.slice(0, 4) : [];
    const companions = rawCompanions.map((item) =>
      typeof item === 'string' ? item.slice(0, 120) : ''
    );
    const phone = typeof body?.phone === 'string' ? body.phone.slice(0, 30) : '';

    try {
      const sheetStatus = googleSheetSyncWorker.getStatus();
      const isMissing = sheetStatus.lastSyncAtMs === null;
      const isStale =
        sheetStatus.lastSyncAtMs !== null && Date.now() - sheetStatus.lastSyncAtMs > 15_000;
      if (isMissing || isStale) {
        await Promise.race([
          googleSheetSyncWorker.syncNow().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, isMissing ? 4000 : 1800)),
        ]);
      }
      const result = await nameRegistryStore.checkAllConflicts({ fullName, companions, phone });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Gagal memeriksa ketersediaan nama dan nomor telepon.' });
    }
  });

  registrationNamesRouter.post('/commit-names', async (req: Request, res: Response) => {
    const body = req.body as {
      emailHash?: unknown;
      fullName?: unknown;
      companions?: unknown;
      phone?: unknown;
    };
    const emailHash = typeof body?.emailHash === 'string' ? body.emailHash.trim() : '';
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim().slice(0, 120) : '';
    const rawCompanions = Array.isArray(body?.companions) ? body.companions.slice(0, 4) : [];
    const companions = rawCompanions
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().slice(0, 120))
      .filter((item) => item.length >= 2);
    const phone = typeof body?.phone === 'string' ? body.phone.trim().slice(0, 30) : '';

    if (!/^[a-f0-9]{64}$/i.test(emailHash) || fullName.length < 2) {
      res.status(400).json({ error: 'Payload pendaftaran nama tidak valid.' });
      return;
    }

    const ok = await nameRegistryStore.verifyAndCommitRegistration({
      emailHash,
      fullName,
      companions,
      phone,
    });
    if (!ok) {
      res.status(403).json({ error: 'Pendaftaran belum terverifikasi di database.' });
      return;
    }
    res.json({ ok: true });
  });

  registrationNamesRouter.post(
    '/sync-name-index',
    (req, res, next) => {
      void requireCommitteeAdmin(req, res, next);
    },
    async (req: Request, res: Response) => {
      const body = req.body as { records?: unknown };
      if (!Array.isArray(body?.records)) {
        res.status(400).json({ error: 'Daftar records tidak valid.' });
        return;
      }

      const sanitized = body.records.slice(0, 2500).map((item) => {
        const rec = (item && typeof item === 'object' ? item : {}) as {
          emailHash?: unknown;
          fullName?: unknown;
          companions?: unknown;
          phone?: unknown;
        };
        return {
          emailHash: typeof rec.emailHash === 'string' ? rec.emailHash : '',
          fullName: typeof rec.fullName === 'string' ? rec.fullName : '',
          companions: Array.isArray(rec.companions)
            ? rec.companions.filter((c): c is string => typeof c === 'string').slice(0, 4)
            : [],
          phone: typeof rec.phone === 'string' ? rec.phone : '',
        };
      });

      const count = await nameRegistryStore.syncFromAdminRecords(sanitized);
      res.json({ ok: true, count });
    }
  );

  app.use('/api/registrations', registrationNamesRouter);

  // Guard unknown /api/* routes before SPA fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server JKI Maranatha berjalan di http://0.0.0.0:${PORT}`);
    void whatsappBotManager.restoreExistingSessionIfPresent();
    void nameRegistryStore.ensureLoaded();
    googleSheetSyncWorker.startBackgroundAutoSync();
  });
}

bootstrapServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
