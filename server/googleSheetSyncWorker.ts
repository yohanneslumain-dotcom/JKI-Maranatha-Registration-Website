import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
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
  computeSheetContentSuppressionHash,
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
const POST_DELETE_COOLDOWN_MS = 20_000;
const TOMBSTONE_FILE = path.resolve(process.cwd(), '.data', 'deleted-sheet-hashes.json');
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
  private suppressedHashes = new Set<string>();
  private confirmedExistingHashes = new Set<string>();
  private tombstonesLoaded = false;
  private syncPausedUntilMs = 0;

  private async ensureTombstonesLoaded(): Promise<void> {
    if (this.tombstonesLoaded) return;
    try {
      const raw = await fs.readFile(TOMBSTONE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && /^[a-f0-9]{64}$/i.test(item)) {
            this.suppressedHashes.add(item.toLowerCase());
          }
        }
      }
    } catch {
      // File does not exist yet
    } finally {
      this.tombstonesLoaded = true;
    }
  }

  private async persistTombstones(): Promise<void> {
    try {
      await fs.mkdir(path.dirname(TOMBSTONE_FILE), { recursive: true });
      await fs.writeFile(
        TOMBSTONE_FILE,
        JSON.stringify(Array.from(this.suppressedHashes)),
        'utf8'
      );
    } catch {
      // Best effort persistence
    }
  }

  public async suppressDeletedHashes(emailHashes: string[]): Promise<number> {
    await this.ensureTombstonesLoaded();
    let added = 0;
    const validHashes: string[] = [];
    for (const raw of emailHashes) {
      const hash = String(raw ?? '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(hash)) continue;
      validHashes.push(hash);
      if (!this.suppressedHashes.has(hash)) {
        this.suppressedHashes.add(hash);
        added += 1;
      }
    }
    this.syncPausedUntilMs = Math.max(this.syncPausedUntilMs, Date.now() + POST_DELETE_COOLDOWN_MS);
    if (added > 0) {
      await this.persistTombstones();
    }
    if (validHashes.length > 0) {
      await nameRegistryStore.removeRecordsByHashes(validHashes);
    }
    return this.suppressedHashes.size;
  }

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
      if (Date.now() < this.syncPausedUntilMs) return;
      void this.syncNow().catch(() => {
        // Error already recorded in worker status snapshot
      });
    }, AUTO_SYNC_INTERVAL_MS);
  }

  public async fetchRawSheetRows(): Promise<string[][]> {
    const cacheBustedUrl = `${SHEET_CSV_URL}&_t=${Date.now()}`;
    const res = await fetch(cacheBustedUrl, {
      cache: 'no-store',
      headers: {
        Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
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
    emailHash: string,
    contentHash: string
  ): Promise<'imported' | 'skipped' | 'quota_closed' | 'deleted_locked'> {
    const regRef = doc(db, 'registrations', emailHash);
    const lockRef = doc(db, 'emailLocks', emailHash);
    const deletedLockRef = doc(db, 'deletedSheetLocks', emailHash);
    const contentDeletedLockRef = doc(db, 'deletedSheetLocks', contentHash);
    const quotaRef = doc(db, 'serviceQuotas', rec.serviceId);

    const [preLockSnap, preDeletedSnap, preContentDeletedSnap] = await Promise.all([
      getDoc(lockRef),
      getDoc(deletedLockRef),
      getDoc(contentDeletedLockRef),
    ]);

    if (preDeletedSnap.exists() || preContentDeletedSnap.exists()) {
      return 'deleted_locked';
    }
    if (preLockSnap.exists()) {
      return 'skipped';
    }

    const ticketCode = rec.existingTicketCode || generateTicketCode();
    let outcome: 'imported' | 'skipped' | 'quota_closed' | 'deleted_locked' = 'imported';

    await runTransaction(db, async (tx) => {
      const [lockSnap, deletedSnap, contentDeletedSnap, quotaSnap] = await Promise.all([
        tx.get(lockRef),
        tx.get(deletedLockRef),
        tx.get(contentDeletedLockRef),
        tx.get(quotaRef),
      ]);

      if (deletedSnap.exists() || contentDeletedSnap.exists()) {
        outcome = 'deleted_locked';
        return;
      }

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
      await this.ensureTombstonesLoaded();
      const rawRows = await this.fetchRawSheetRows();
      const parsedRows = await parseAllSheetRows(rawRows);
      const sheetColumns = rawRows.length > 0 ? detectSheetColumns(rawRows[0]) : null;
      this.totalSheetRows = parsedRows.length;

      const parsedWithHashes: {
        rec: ParsedSheetRegistration;
        emailHash: string;
        contentHash: string;
      }[] = [];
      for (const rec of parsedRows) {
        const [emailHash, contentHash] = await Promise.all([
          sha256Hex(rec.email),
          computeSheetContentSuppressionHash(rec.serviceId, rec.fullName, rec.phone),
        ]);
        parsedWithHashes.push({ rec, emailHash, contentHash });
      }

      const activeSheetEntries = parsedWithHashes
        .filter(
          ({ emailHash, contentHash }) =>
            !this.suppressedHashes.has(emailHash) && !this.suppressedHashes.has(contentHash)
        )
        .map(({ rec }) => {
          const rawCompanionCell =
            sheetColumns && rawRows[rec.rowNumber - 1]
              ? String(rawRows[rec.rowNumber - 1][sheetColumns.companionsIdx] ?? '').trim()
              : '';
          const companionsForIndex = rawCompanionCell
            ? [...rec.companions, rawCompanionCell]
            : rec.companions;
          return {
            emailHash: `sheet-${rec.rowNumber}`,
            fullName: rec.fullName,
            companions: companionsForIndex,
            phone: rec.phone,
          };
        });
      await nameRegistryStore.updateFromSheet(activeSheetEntries);

      const db = getWorkerFirestore();
      const seenHashes = new Set<string>();
      let imported = 0;
      let skipped = 0;
      let failed = 0;
      let newlySuppressedCount = 0;

      for (const { rec, emailHash, contentHash } of parsedWithHashes) {
        if (
          seenHashes.has(emailHash) ||
          this.suppressedHashes.has(emailHash) ||
          this.suppressedHashes.has(contentHash) ||
          this.confirmedExistingHashes.has(emailHash)
        ) {
          skipped += 1;
          continue;
        }
        seenHashes.add(emailHash);

        // If a deletion happened while this sync loop was running, abort resurrecting it
        if (Date.now() < this.syncPausedUntilMs) {
          skipped += 1;
          continue;
        }

        try {
          const result = await this.importSingleRow(db, rec, emailHash, contentHash);
          if (result === 'imported') {
            this.confirmedExistingHashes.add(emailHash);
            imported += 1;
          } else if (result === 'deleted_locked') {
            if (!this.suppressedHashes.has(emailHash)) {
              this.suppressedHashes.add(emailHash);
              newlySuppressedCount += 1;
            }
            skipped += 1;
          } else {
            if (result === 'skipped') {
              this.confirmedExistingHashes.add(emailHash);
            }
            skipped += 1;
          }
        } catch {
          failed += 1;
        }
      }

      if (newlySuppressedCount > 0) {
        await this.persistTombstones();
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
