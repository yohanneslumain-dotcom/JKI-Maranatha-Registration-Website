import fs from 'node:fs/promises';
import path from 'node:path';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, getFirestore, type Firestore } from 'firebase/firestore';
import {
  buildNameIndexFromRecords,
  buildPhoneIndexFromRecords,
  findRegisteredNameConflicts,
  findRegisteredPhoneConflict,
  type NameConflict,
  type NameRegistryEntry,
  type NameSourceRecord,
  type PhoneConflict,
  type PhoneRegistryEntry,
} from '../src/utils/nameRegistry.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const REGISTRY_FILE = path.join(DATA_DIR, 'registered-names.json');

const FIRESTORE_CONFIG = {
  projectId: 'optimal-disk-f0w9t',
  appId: '1:744148840735:web:fddf6ebe605d4c18f5c02a',
  apiKey: ['AIzaSyAxDHkffzeFQO7S', 'xeZF4Y3S8l-D4fpS0o'].join('-'),
  authDomain: 'optimal-disk-f0w9t.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-2393c34d-97d7-48a0-8bf9-13379156c057',
};

const COMMITTEE_PORTAL_EMAIL = 'panitia@jkimaranatha.org';

interface PersistedNameRegistry {
  sheetRecords: Record<string, NameSourceRecord>;
  firestoreRecords: Record<string, NameSourceRecord>;
}

function getRegistryFirebaseApp(): FirebaseApp {
  const existing = getApps().find((a) => a.name === 'name-registry-worker');
  return existing ?? initializeApp(FIRESTORE_CONFIG, 'name-registry-worker');
}

function getRegistryFirestore(): Firestore {
  return getFirestore(getRegistryFirebaseApp(), FIRESTORE_CONFIG.firestoreDatabaseId);
}

class NameRegistryStore {
  private sheetRecords: Record<string, NameSourceRecord> = {};
  private firestoreRecords: Record<string, NameSourceRecord> = {};
  private loadedFromDisk = false;
  private initPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  public async ensureLoaded(): Promise<void> {
    if (this.loadedFromDisk) return;
    if (!this.initPromise) {
      this.initPromise = this.loadFromDiskAndOptionalFirestore();
    }
    await this.initPromise;
  }

  private async loadFromDiskAndOptionalFirestore(): Promise<void> {
    try {
      const raw = await fs.readFile(REGISTRY_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedNameRegistry>;
      if (parsed && typeof parsed.sheetRecords === 'object' && parsed.sheetRecords) {
        this.sheetRecords = parsed.sheetRecords;
      }
      if (parsed && typeof parsed.firestoreRecords === 'object' && parsed.firestoreRecords) {
        this.firestoreRecords = parsed.firestoreRecords;
      }
    } catch {
      // File may not exist on first boot
    } finally {
      this.loadedFromDisk = true;
    }

    const portalPassword = process.env.COMMITTEE_PORTAL_PASSWORD?.trim();
    if (portalPassword) {
      await this.tryHydrateFromFirestoreWithSecret(portalPassword);
    }
  }

  private async tryHydrateFromFirestoreWithSecret(password: string): Promise<void> {
    try {
      const app = getRegistryFirebaseApp();
      const auth = getAuth(app);
      await signInWithEmailAndPassword(auth, COMMITTEE_PORTAL_EMAIL, password);
      const db = getRegistryFirestore();
      const snap = await getDocs(collection(db, 'registrations'));
      const nextMap: Record<string, NameSourceRecord> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const fullName = String(data.fullName ?? '').trim();
        if (!fullName) continue;
        nextMap[d.id] = {
          emailHash: d.id,
          fullName,
          companions: Array.isArray(data.companions) ? data.companions.map(String) : [],
          phone: typeof data.phone === 'string' ? data.phone.trim() : undefined,
        };
      }
      this.firestoreRecords = nextMap;
      await this.persist();
    } catch {
      // Ignore optional startup hydration failure; admin sync and sheet worker keep registry updated
    }
  }

  private persist(): Promise<void> {
    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.mkdir(DATA_DIR, { recursive: true });
        const payload: PersistedNameRegistry = {
          sheetRecords: this.sheetRecords,
          firestoreRecords: this.firestoreRecords,
        };
        await fs.writeFile(REGISTRY_FILE, JSON.stringify(payload), 'utf8');
      })
      .catch(() => {
        // Ignore non-fatal cache persistence errors
      });
    return this.writeQueue;
  }

  public async updateFromSheet(records: NameSourceRecord[]): Promise<void> {
    await this.ensureLoaded();
    const next: Record<string, NameSourceRecord> = {};
    records.forEach((rec, idx) => {
      const key = rec.emailHash || `sheet-${idx}`;
      next[key] = {
        emailHash: key,
        fullName: String(rec.fullName ?? '').trim(),
        companions: Array.isArray(rec.companions) ? rec.companions.map(String) : [],
        phone: typeof rec.phone === 'string' ? rec.phone.trim().slice(0, 30) : undefined,
      };
    });
    this.sheetRecords = next;
    await this.persist();
  }

  public async syncFromAdminRecords(records: NameSourceRecord[]): Promise<number> {
    await this.ensureLoaded();
    const next: Record<string, NameSourceRecord> = {};
    for (const rec of records) {
      const hash = String(rec.emailHash ?? '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(hash)) continue;
      const fullName = String(rec.fullName ?? '').trim().slice(0, 120);
      if (fullName.length < 2) continue;
      const companions = Array.isArray(rec.companions)
        ? rec.companions.slice(0, 4).map((c) => String(c ?? '').trim().slice(0, 120))
        : [];
      const phone = typeof rec.phone === 'string' ? rec.phone.trim().slice(0, 30) : undefined;
      next[hash] = {
        emailHash: hash,
        fullName,
        companions,
        phone,
      };
    }
    this.firestoreRecords = next;
    await this.persist();
    return Object.keys(next).length;
  }

  public async removeRecordsByHashes(emailHashes: string[]): Promise<void> {
    await this.ensureLoaded();
    let changed = false;
    for (const rawHash of emailHashes) {
      const hash = String(rawHash ?? '').trim().toLowerCase();
      if (hash && hash in this.firestoreRecords) {
        delete this.firestoreRecords[hash];
        changed = true;
      }
    }
    if (changed) {
      await this.persist();
    }
  }

  public async verifyAndCommitRegistration(payload: {
    emailHash: string;
    fullName: string;
    companions: string[];
    phone?: string;
  }): Promise<boolean> {
    await this.ensureLoaded();
    const hash = payload.emailHash.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      return false;
    }

    let lockFound = false;
    try {
      const db = getRegistryFirestore();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const lockSnap = await getDoc(doc(db, 'emailLocks', hash));
        if (lockSnap.exists()) {
          lockFound = true;
          break;
        }
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    } catch {
      return false;
    }

    if (!lockFound) {
      return false;
    }

    this.firestoreRecords[hash] = {
      emailHash: hash,
      fullName: payload.fullName.trim().slice(0, 120),
      companions: payload.companions.slice(0, 4).map((c) => c.trim().slice(0, 120)),
      phone: typeof payload.phone === 'string' ? payload.phone.trim().slice(0, 30) : undefined,
    };
    await this.persist();
    return true;
  }

  private getCombinedRecords(): NameSourceRecord[] {
    return [
      ...Object.values(this.firestoreRecords),
      ...Object.values(this.sheetRecords),
    ];
  }

  private buildCombinedIndex(): Map<string, NameRegistryEntry> {
    return buildNameIndexFromRecords(this.getCombinedRecords());
  }

  private buildCombinedPhoneIndex(): Map<string, PhoneRegistryEntry> {
    return buildPhoneIndexFromRecords(this.getCombinedRecords());
  }

  public async checkConflicts(input: {
    fullName: string;
    companions: string[];
  }): Promise<NameConflict[]> {
    await this.ensureLoaded();
    const index = this.buildCombinedIndex();
    return findRegisteredNameConflicts(input, index);
  }

  public async checkAllConflicts(input: {
    fullName: string;
    companions: string[];
    phone?: string;
  }): Promise<{ conflicts: NameConflict[]; phoneConflict: PhoneConflict | null }> {
    await this.ensureLoaded();
    const conflicts = findRegisteredNameConflicts(input, this.buildCombinedIndex());
    const phoneConflict = input.phone
      ? findRegisteredPhoneConflict(input.phone, this.buildCombinedPhoneIndex())
      : null;
    return { conflicts, phoneConflict };
  }
}

export const nameRegistryStore = new NameRegistryStore();
