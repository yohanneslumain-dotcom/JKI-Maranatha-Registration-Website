import crypto from 'node:crypto';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  doc,
  getDoc,
  getFirestore,
  runTransaction,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import {
  detectSheetColumns,
  parseAllSheetRows,
  parseCsvRows,
  sha256Hex,
  type ParsedSheetRegistration,
} from '../src/utils/googleSheetImport.ts';
import { nameRegistryStore } from './nameRegistryStore.ts';

const SPREADSHEET_ID = '17cnYWxzS4RXnFaF8ucWM6Ouer6lBFb27H44reBMgmAA';
const SHEET_CSV_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/export?format=csv`;
const DEFAULT_CAPACITY = 400;
const AUTO_SYNC_INTERVAL_MS = 45_000;
const TICKET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const FIRESTORE_CONFIG = {
  projectId: 'optimal-disk-f0w9t',
  appId: '1:744148840735:web:fddf6ebe605d4c18f5c02a',
  apiKey: ['AIzaSyAxDHkffzeFQO7S', 'xeZF4Y3S8l-D4fpS0o'].join('-'),
  authDomain: 'optimal-disk-f0w9t.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-2393c34d-97d7-48a0-8bf9-13379156c057',
};

export interface SheetSyncWorkerSnapshot {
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

function generateTicketCode(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += TICKET_ALPHABET[bytes[i] % TICKET_ALPHABET.length];
  }
  return `MRN-${suffix}`;
}

function getWorkerFirestore(): Firestore {
  const existing = getApps().find((a: FirebaseApp) => a.name === 'sheet-sync-worker');
  const app = existing ?? initializeApp(FIRESTORE_CONFIG, 'sheet-sync-worker');
  return getFirestore(app, FIRESTORE_CONFIG.firestoreDatabaseId);
}

class GoogleSheetSyncWorker {
  private status: 'idle' | 'syncing' | 'ok' | 'error' = 'idle';
  private lastSyncAtMs: number | null = null;
  private lastImportedCount = 0;
  private totalImportedSinceStart = 0;
  private totalSheetRows = 0;
  private skippedExistingCount = 0;
  private failedRowCount = 0;
  private lastError: string | null = null;
  private syncPromise: Promise<SheetSyncWorkerSnapshot> | null = null;
  private intervalHandle: NodeJS.Timeout | null = null;

  public getStatus(): SheetSyncWorkerSnapshot {
    return {
      status: this.status,
      lastSyncAtMs: this.lastSyncAtMs,
      lastImportedCount: this.lastImportedCount,
      totalImportedSinceStart: this.totalImportedSinceStart,
      totalSheetRows: this.totalSheetRows,
      skippedExistingCount: this.skippedExistingCount,
      failedRowCount: this.failedRowCount,
      lastError: this.lastError,
      autoSyncIntervalSeconds: Math.round(AUTO_SYNC_INTERVAL_MS / 1000),
    };
  }

  public startBackgroundAutoSync(): void {
    if (this.intervalHandle) return;

    setTimeout(() => {
      void this.syncNow().catch(() => {
        // Error already recorded in worker status snapshot
      });
    }, 2500);

    this.intervalHandle = setInterval(() => {
      void this.syncNow().catch(() => {
        // Error already recorded in worker status snapshot
      });
    }, AUTO_SYNC_INTERVAL_MS);
  }

  public async fetchRawSheetRows(): Promise<string[][]> {
    const res = await fetch(SHEET_CSV_URL, {
      headers: {
        Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
    });

    if (!res.ok) {
      throw new Error(`Gagal membaca Google Sheet (HTTP ${res.status}).`);
    }

    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    if (contentType.includes('text/html') && text.toLowerCase().includes('<!doctype html')) {
      throw new Error(
        'Google Sheet belum dibagikan untuk pembacaan otomatis. Silakan gunakan tombol "Sign in with Google" di Portal Panitia.'
      );
    }

    return parseCsvRows(text);
  }

  public async syncNow(): Promise<SheetSyncWorkerSnapshot> {
    if (this.syncPromise) {
      return this.syncPromise;
    }

    this.syncPromise = this.runSync().finally(() => {
      this.syncPromise = null;
    });

    return this.syncPromise;
  }

  private async importSingleRow(
    db: Firestore,
    rec: ParsedSheetRegistration,
    emailHash: string
  ): Promise<'imported' | 'skipped' | 'quota_closed'> {
    const regRef = doc(db, 'registrations', emailHash);
    const lockRef = doc(db, 'emailLocks', emailHash);
    const quotaRef = doc(db, 'serviceQuotas', rec.serviceId);

    const preLockSnap = await getDoc(lockRef);
    if (preLockSnap.exists()) {
      return 'skipped';
    }

    const ticketCode = rec.existingTicketCode || generateTicketCode();
    let outcome: 'imported' | 'skipped' | 'quota_closed' = 'imported';

    await runTransaction(db, async (tx) => {
      const [lockSnap, quotaSnap] = await Promise.all([tx.get(lockRef), tx.get(quotaRef)]);

      if (lockSnap.exists()) {
        outcome = 'skipped';
        return;
      }

      const capacity = quotaSnap.exists()
        ? Number(quotaSnap.data().capacity ?? DEFAULT_CAPACITY)
        : DEFAULT_CAPACITY;
      const bookedSeats = quotaSnap.exists()
        ? Number(quotaSnap.data().bookedSeats ?? 0)
        : 0;
      const isOpen = quotaSnap.exists() ? Boolean(quotaSnap.data().isOpen ?? true) : true;

      if (!isOpen || bookedSeats + rec.seatCount > capacity) {
        outcome = 'quota_closed';
        return;
      }

      tx.set(regRef, {
        emailHash,
        email: rec.email,
        fullName: rec.fullName,
        phone: rec.phone,
        serviceId: rec.serviceId,
        seatCount: rec.seatCount,
        companions: rec.companions,
        ticketCode,
        checkedIn: false,
        createdAt: serverTimestamp(),
      });

      tx.set(lockRef, {
        emailHash,
        serviceId: rec.serviceId,
        createdAt: serverTimestamp(),
      });

      const nextBooked = bookedSeats + rec.seatCount;
      if (quotaSnap.exists()) {
        tx.update(quotaRef, {
          bookedSeats: nextBooked,
          lastRegistrationHash: emailHash,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(quotaRef, {
          serviceId: rec.serviceId,
          capacity: DEFAULT_CAPACITY,
          bookedSeats: nextBooked,
          isOpen: true,
          lastRegistrationHash: emailHash,
          updatedAt: serverTimestamp(),
        });
      }
    });

    return outcome;
  }

  private async runSync(): Promise<SheetSyncWorkerSnapshot> {
    this.status = 'syncing';
    this.lastError = null;

    try {
      const rawRows = await this.fetchRawSheetRows();
      const parsedRows = await parseAllSheetRows(rawRows);
      const sheetColumns = rawRows.length > 0 ? detectSheetColumns(rawRows[0]) : null;
      this.totalSheetRows = parsedRows.length;
      await nameRegistryStore.updateFromSheet(
        parsedRows.map((row) => {
          const rawCompanionCell =
            sheetColumns && rawRows[row.rowNumber - 1]
              ? String(rawRows[row.rowNumber - 1][sheetColumns.companionsIdx] ?? '').trim()
              : '';
          const companionsForIndex = rawCompanionCell
            ? [...row.companions, rawCompanionCell]
            : row.companions;
          return {
            emailHash: `sheet-${row.rowNumber}`,
            fullName: row.fullName,
            companions: companionsForIndex,
            phone: row.phone,
          };
        })
      );

      const db = getWorkerFirestore();
      const seenHashes = new Set<string>();
      let imported = 0;
      let skipped = 0;
      let failed = 0;

      for (const rec of parsedRows) {
        const emailHash = await sha256Hex(rec.email);
        if (seenHashes.has(emailHash)) {
          skipped += 1;
          continue;
        }
        seenHashes.add(emailHash);

        try {
          const result = await this.importSingleRow(db, rec, emailHash);
          if (result === 'imported') {
            imported += 1;
          } else {
            skipped += 1;
          }
        } catch {
          failed += 1;
        }
      }

      this.status = 'ok';
      this.lastSyncAtMs = Date.now();
      this.lastImportedCount = imported;
      this.totalImportedSinceStart += imported;
      this.skippedExistingCount = skipped;
      this.failedRowCount = failed;

      if (imported > 0) {
        console.log(
          `[SheetSync] Berhasil mengimpor ${imported} data baru dari Google Sheet (${parsedRows.length} total baris).`
        );
      }
    } catch (err) {
      this.status = 'error';
      this.lastSyncAtMs = Date.now();
      this.lastError =
        err instanceof Error ? err.message : 'Gagal menyinkronkan data dari Google Sheet.';
    }

    return this.getStatus();
  }
}

export const googleSheetSyncWorker = new GoogleSheetSyncWorker();
