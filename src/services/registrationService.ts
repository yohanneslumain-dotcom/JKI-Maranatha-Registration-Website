import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { EVENT_INFO, GOOGLE_SHEET_CONFIG, ServiceId } from '../constants/eventConfig';
import {
  buildNameIndexFromRecords,
  buildPhoneIndexFromRecords,
  findRegisteredNameConflicts,
  findRegisteredPhoneConflict,
  type NameConflict,
  type NameRegistryEntry,
  type NameSourceRecord,
  type PhoneConflict,
} from '../utils/nameRegistry';
import {
  computeSheetContentSuppressionHash,
  extractNameRecordsFromSheetCsv,
} from '../utils/googleSheetImport';
import {
  buildOptionalPlaceholderEmail,
  computeAdminQuotaAdjustments,
  generateTicketCode,
  hashEmailSha256,
  hasRealEmail,
  normalizeEmail,
  OPTIONAL_PLACEHOLDER_PHONE,
  RegistrationRecord,
  SanitizedAdminEditPayload,
  SanitizedRegistrationPayload,
  ServiceQuotaState,
} from '../utils/registrationValidation';

export class DuplicateEmailError extends Error {
  public readonly registeredServiceId?: ServiceId;

  constructor(serviceId?: ServiceId) {
    super('Email ini sudah terdaftar sebelumnya. Setiap alamat email hanya dapat mendaftar 1 kali.');
    this.name = 'DuplicateEmailError';
    this.registeredServiceId = serviceId;
  }
}

export class QuotaFullError extends Error {
  public readonly remainingSeats: number;

  constructor(remainingSeats: number, isClosed = false) {
    super(
      isClosed
        ? 'Pendaftaran untuk sesi yang dipilih saat ini telah ditutup.'
        : remainingSeats <= 0
          ? 'Kuota kursi untuk sesi ini sudah penuh dan pendaftaran ditutup otomatis. Silakan pilih sesi lainnya.'
          : `Sisa kursi untuk sesi ini tinggal ${remainingSeats} kursi.`
    );
    this.name = 'QuotaFullError';
    this.remainingSeats = remainingSeats;
  }
}

export function getDefaultQuotas(): Record<ServiceId, ServiceQuotaState> {
  return {
    pagi: {
      serviceId: 'pagi',
      capacity: EVENT_INFO.defaultCapacityPerSession,
      bookedSeats: 0,
      isOpen: true,
    },
    sore: {
      serviceId: 'sore',
      capacity: EVENT_INFO.defaultCapacityPerSession,
      bookedSeats: 0,
      isOpen: true,
    },
  };
}

export function subscribeServiceQuotas(
  onUpdate: (quotas: Record<ServiceId, ServiceQuotaState>) => void
): () => void {
  const state: Record<ServiceId, ServiceQuotaState> = getDefaultQuotas();

  const attachListener = (serviceId: ServiceId) => {
    const path = `serviceQuotas/${serviceId}`;
    return onSnapshot(
      doc(db, 'serviceQuotas', serviceId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          state[serviceId] = {
            serviceId,
            capacity: typeof data.capacity === 'number' ? data.capacity : EVENT_INFO.defaultCapacityPerSession,
            bookedSeats: typeof data.bookedSeats === 'number' ? data.bookedSeats : 0,
            isOpen: typeof data.isOpen === 'boolean' ? data.isOpen : true,
          };
        } else {
          state[serviceId] = {
            serviceId,
            capacity: EVENT_INFO.defaultCapacityPerSession,
            bookedSeats: 0,
            isOpen: true,
          };
        }
        onUpdate({ pagi: { ...state.pagi }, sore: { ...state.sore } });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
  };

  const unsubPagi = attachListener('pagi');
  const unsubSore = attachListener('sore');

  return () => {
    unsubPagi();
    unsubSore();
  };
}

export async function checkEmailRegistered(
  email: string
): Promise<{ exists: boolean; serviceId?: ServiceId }> {
  const emailHash = await hashEmailSha256(email);
  const path = `emailLocks/${emailHash}`;
  try {
    const snap = await getDoc(doc(db, 'emailLocks', emailHash));
    if (snap.exists()) {
      const data = snap.data();
      const sid = data.serviceId === 'pagi' || data.serviceId === 'sore' ? data.serviceId : undefined;
      return { exists: true, serviceId: sid };
    }
    return { exists: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

const LOCAL_NAME_CACHE_KEY = 'jki_natal_local_registered_names_v1';
const DIRECT_SHEET_CACHE_TTL_MS = 15_000;

let cachedDirectSheetRecords: NameSourceRecord[] | null = null;
let cachedDirectSheetFetchedAtMs = 0;
let directSheetFetchInFlight: Promise<NameSourceRecord[]> | null = null;

function readLocalNameCache(): NameSourceRecord[] {
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_NAME_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is NameSourceRecord => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        emailHash: typeof item.emailHash === 'string' ? item.emailHash : undefined,
        fullName: String(item.fullName ?? ''),
        companions: Array.isArray(item.companions) ? item.companions.map(String) : [],
        phone: typeof item.phone === 'string' ? item.phone : undefined,
      }))
      .filter((item) => item.fullName.trim().length >= 2);
  } catch {
    return [];
  }
}

function appendLocalNameCache(record: NameSourceRecord, removeEmailHash?: string): void {
  try {
    const existing = readLocalNameCache().filter(
      (item) => item.emailHash !== record.emailHash && item.emailHash !== removeEmailHash
    );
    existing.push(record);
    globalThis.localStorage?.setItem(
      LOCAL_NAME_CACHE_KEY,
      JSON.stringify(existing.slice(-200))
    );
  } catch {
    // Ignore storage quota or disabled storage
  }
}

async function fetchDirectSheetNameRecords(): Promise<NameSourceRecord[]> {
  const now = Date.now();
  if (cachedDirectSheetRecords && now - cachedDirectSheetFetchedAtMs < DIRECT_SHEET_CACHE_TTL_MS) {
    return cachedDirectSheetRecords;
  }
  if (directSheetFetchInFlight) {
    return directSheetFetchInFlight;
  }

  directSheetFetchInFlight = (async () => {
    const csvUrl = `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_CONFIG.spreadsheetId}/export?format=csv`;
    const res = await fetch(csvUrl, {
      headers: { Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    if (text.trimStart().toLowerCase().startsWith('<!doctype html')) {
      throw new Error('Google Sheet returned HTML');
    }

    const records: NameSourceRecord[] = extractNameRecordsFromSheetCsv(text);

    cachedDirectSheetRecords = records;
    cachedDirectSheetFetchedAtMs = Date.now();
    return records;
  })().finally(() => {
    directSheetFetchInFlight = null;
  });

  return directSheetFetchInFlight;
}

export async function checkNamesWithDirectFallback(input: {
  fullName: string;
  companions: string[];
  phone?: string;
}): Promise<{ verified: boolean; conflicts: NameConflict[]; phoneConflict: PhoneConflict | null }> {
  try {
    const sheetRecords = await fetchDirectSheetNameRecords();
    const localRecords = readLocalNameCache();
    const combinedRecords = [...localRecords, ...sheetRecords];
    const index: Map<string, NameRegistryEntry> = buildNameIndexFromRecords(combinedRecords);
    const phoneIndex = buildPhoneIndexFromRecords(combinedRecords);
    return {
      verified: true,
      conflicts: findRegisteredNameConflicts(input, index),
      phoneConflict: input.phone ? findRegisteredPhoneConflict(input.phone, phoneIndex) : null,
    };
  } catch {
    return { verified: false, conflicts: [], phoneConflict: null };
  }
}

export async function checkNamesRegisteredStrict(input: {
  fullName: string;
  companions: string[];
  phone?: string;
}): Promise<{ verified: boolean; conflicts: NameConflict[]; phoneConflict: PhoneConflict | null }> {
  try {
    const res = await fetch('/api/registrations/check-names', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const body = (await res.json()) as {
        conflicts?: NameConflict[];
        phoneConflict?: PhoneConflict | null;
      };
      const apiConflicts = Array.isArray(body.conflicts) ? body.conflicts : [];
      const apiPhoneConflict = body.phoneConflict ?? null;

      // Also merge any locally recorded web registrations on this device
      const localRecords = readLocalNameCache();
      let mergedConflicts = apiConflicts;
      let mergedPhoneConflict = apiPhoneConflict;
      if (localRecords.length > 0) {
        if (mergedConflicts.length === 0) {
          mergedConflicts = findRegisteredNameConflicts(
            input,
            buildNameIndexFromRecords(localRecords)
          );
        }
        if (!mergedPhoneConflict && input.phone) {
          mergedPhoneConflict = findRegisteredPhoneConflict(
            input.phone,
            buildPhoneIndexFromRecords(localRecords)
          );
        }
      }
      return {
        verified: true,
        conflicts: mergedConflicts,
        phoneConflict: mergedPhoneConflict,
      };
    }
  } catch {
    // Fall through to direct Google Sheet verification below
  }

  return checkNamesWithDirectFallback(input);
}

export async function checkNamesRegistered(input: {
  fullName: string;
  companions: string[];
  phone?: string;
}): Promise<NameConflict[]> {
  const result = await checkNamesRegisteredStrict(input);
  return result.conflicts;
}

export async function commitRegisteredNamesToServer(record: RegistrationRecord): Promise<void> {
  appendLocalNameCache({
    emailHash: record.emailHash,
    fullName: record.fullName,
    companions: record.companions,
    phone: record.phone,
  });

  const payload = JSON.stringify({
    emailHash: record.emailHash,
    fullName: record.fullName,
    companions: record.companions,
    phone: record.phone,
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch('/api/registrations/commit-names', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      if (res.ok) return;
    } catch {
      // Retry briefly once on transient network error
    }
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

export async function syncAdminNameIndexToServer(records: RegistrationRecord[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || records.length === 0) return;
  try {
    const idToken = await user.getIdToken();
    await fetch('/api/registrations/sync-name-index', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        records: records.map((r) => ({
          emailHash: r.emailHash,
          fullName: r.fullName,
          companions: r.companions,
          phone: r.phone,
        })),
      }),
    });
  } catch {
    // Ignore non-fatal sync error on static hosts
  }
}

export async function submitChristmasRegistration(
  payload: SanitizedRegistrationPayload
): Promise<RegistrationRecord> {
  const effectiveEmail =
    payload.email ||
    (await buildOptionalPlaceholderEmail(payload.fullName, payload.phone, payload.serviceId));
  const emailHash = await hashEmailSha256(effectiveEmail);
  const ticketCode = generateTicketCode();

  const regRef = doc(db, 'registrations', emailHash);
  const lockRef = doc(db, 'emailLocks', emailHash);
  const quotaRef = doc(db, 'serviceQuotas', payload.serviceId);

  try {
    await runTransaction(db, async (tx) => {
      const [lockSnap, quotaSnap] = await Promise.all([tx.get(lockRef), tx.get(quotaRef)]);

      if (lockSnap.exists()) {
        const existingService = lockSnap.data()?.serviceId;
        throw new DuplicateEmailError(
          existingService === 'pagi' || existingService === 'sore' ? existingService : undefined
        );
      }

      const currentCapacity = quotaSnap.exists()
        ? Number(quotaSnap.data().capacity ?? EVENT_INFO.defaultCapacityPerSession)
        : EVENT_INFO.defaultCapacityPerSession;
      const currentBooked = quotaSnap.exists() ? Number(quotaSnap.data().bookedSeats ?? 0) : 0;
      const isOpen = quotaSnap.exists() ? Boolean(quotaSnap.data().isOpen ?? true) : true;

      if (!isOpen) {
        throw new QuotaFullError(Math.max(0, currentCapacity - currentBooked), true);
      }

      const nextBooked = currentBooked + payload.seatCount;
      if (nextBooked > currentCapacity) {
        throw new QuotaFullError(Math.max(0, currentCapacity - currentBooked), false);
      }

      tx.set(regRef, {
        emailHash,
        email: effectiveEmail,
        fullName: payload.fullName,
        phone: payload.phone || OPTIONAL_PLACEHOLDER_PHONE,
        serviceId: payload.serviceId,
        seatCount: payload.seatCount,
        companions: payload.companions,
        ticketCode,
        checkedIn: false,
        createdAt: serverTimestamp(),
      });

      tx.set(lockRef, {
        emailHash,
        serviceId: payload.serviceId,
        createdAt: serverTimestamp(),
      });

      if (quotaSnap.exists()) {
        tx.update(quotaRef, {
          bookedSeats: nextBooked,
          lastRegistrationHash: emailHash,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(quotaRef, {
          serviceId: payload.serviceId,
          capacity: EVENT_INFO.defaultCapacityPerSession,
          bookedSeats: nextBooked,
          isOpen: true,
          lastRegistrationHash: emailHash,
          updatedAt: serverTimestamp(),
        });
      }
    });

    return {
      emailHash,
      email: effectiveEmail,
      fullName: payload.fullName,
      phone: payload.phone,
      serviceId: payload.serviceId,
      seatCount: payload.seatCount,
      companions: payload.companions,
      ticketCode,
      checkedIn: false,
      createdAtMs: Date.now(),
    };
  } catch (error) {
    if (error instanceof DuplicateEmailError || error instanceof QuotaFullError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `registrations/${emailHash}`);
  }
}

export function subscribeAllRegistrations(
  onData: (records: RegistrationRecord[]) => void,
  onPermissionError: (err: Error) => void
): () => void {
  const path = 'registrations';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: RegistrationRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const ts = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
        return {
          emailHash: d.id,
          email: String(data.email ?? ''),
          fullName: String(data.fullName ?? ''),
          phone: String(data.phone ?? ''),
          serviceId: data.serviceId === 'sore' ? 'sore' : 'pagi',
          seatCount: Number(data.seatCount ?? 1),
          companions: Array.isArray(data.companions) ? data.companions.map(String) : [],
          ticketCode: String(data.ticketCode ?? ''),
          checkedIn: Boolean(data.checkedIn),
          createdAtMs: ts,
        };
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onPermissionError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function toggleRegistrationCheckIn(
  emailHash: string,
  nextCheckedIn: boolean
): Promise<void> {
  const path = `registrations/${emailHash}`;
  try {
    await updateDoc(doc(db, 'registrations', emailHash), {
      checkedIn: nextCheckedIn,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateRegistrationAdmin(
  original: RegistrationRecord,
  updates: SanitizedAdminEditPayload
): Promise<RegistrationRecord> {
  const originalRealEmail = hasRealEmail(original.email) ? normalizeEmail(original.email) : '';
  const nextRealEmail = updates.email ? normalizeEmail(updates.email) : '';
  const emailChanged = originalRealEmail !== nextRealEmail;

  const nextEffectiveEmail = emailChanged
    ? nextRealEmail ||
      (await buildOptionalPlaceholderEmail(updates.fullName, updates.phone, updates.serviceId))
    : original.email;
  const nextHash = emailChanged ? await hashEmailSha256(nextEffectiveEmail) : original.emailHash;
  const isEmailMigrated = nextHash !== original.emailHash;

  const oldRegRef = doc(db, 'registrations', original.emailHash);
  const oldLockRef = doc(db, 'emailLocks', original.emailHash);
  const pagiQuotaRef = doc(db, 'serviceQuotas', 'pagi');
  const soreQuotaRef = doc(db, 'serviceQuotas', 'sore');
  const newRegRef = isEmailMigrated ? doc(db, 'registrations', nextHash) : null;
  const newLockRef = isEmailMigrated ? doc(db, 'emailLocks', nextHash) : null;

  let persistedTicketCode = original.ticketCode;
  let persistedCreatedAtMs = original.createdAtMs;

  try {
    await runTransaction(db, async (tx) => {
      const [oldRegSnap, oldLockSnap, pagiQuotaSnap, soreQuotaSnap, newLockSnap, newRegSnap] =
        await Promise.all([
          tx.get(oldRegRef),
          tx.get(oldLockRef),
          tx.get(pagiQuotaRef),
          tx.get(soreQuotaRef),
          newLockRef ? tx.get(newLockRef) : Promise.resolve(null),
          newRegRef ? tx.get(newRegRef) : Promise.resolve(null),
        ]);

      if (!oldRegSnap.exists()) {
        throw new Error(
          'Data peserta tidak lagi ditemukan di database. Muat ulang halaman lalu coba lagi.'
        );
      }

      if (isEmailMigrated && (newLockSnap?.exists() || newRegSnap?.exists())) {
        const dupService = newLockSnap?.data()?.serviceId;
        throw new DuplicateEmailError(
          dupService === 'pagi' || dupService === 'sore' ? dupService : undefined
        );
      }

      const liveOldData = oldRegSnap.data();
      const liveOldServiceId: ServiceId = liveOldData.serviceId === 'sore' ? 'sore' : 'pagi';
      const liveOldSeatCount = Number(liveOldData.seatCount ?? original.seatCount);
      persistedTicketCode = String(liveOldData.ticketCode ?? original.ticketCode);
      if (isEmailMigrated) {
        persistedCreatedAtMs = Date.now();
      } else if (liveOldData.createdAt instanceof Timestamp) {
        persistedCreatedAtMs = liveOldData.createdAt.toMillis();
      }

      const buildLiveQuotaState = (
        serviceId: ServiceId,
        snap: typeof pagiQuotaSnap
      ): ServiceQuotaState => ({
        serviceId,
        capacity: snap.exists()
          ? Number(snap.data().capacity ?? EVENT_INFO.defaultCapacityPerSession)
          : EVENT_INFO.defaultCapacityPerSession,
        bookedSeats: snap.exists() ? Number(snap.data().bookedSeats ?? 0) : 0,
        isOpen: snap.exists() ? Boolean(snap.data().isOpen ?? true) : true,
      });

      const liveQuotas: Record<ServiceId, ServiceQuotaState> = {
        pagi: buildLiveQuotaState('pagi', pagiQuotaSnap),
        sore: buildLiveQuotaState('sore', soreQuotaSnap),
      };

      const quotaDelta = computeAdminQuotaAdjustments(
        liveOldServiceId,
        liveOldSeatCount,
        updates.serviceId,
        updates.seatCount,
        liveQuotas
      );

      if (quotaDelta.exceedsCapacity) {
        throw new QuotaFullError(quotaDelta.targetRemainingBeforeEdit, false);
      }

      const storedPhone = updates.phone || OPTIONAL_PLACEHOLDER_PHONE;
      const oldQuotaRef = liveOldServiceId === 'pagi' ? pagiQuotaRef : soreQuotaRef;
      const oldQuotaSnap = liveOldServiceId === 'pagi' ? pagiQuotaSnap : soreQuotaSnap;
      const targetQuotaRef = updates.serviceId === 'pagi' ? pagiQuotaRef : soreQuotaRef;
      const targetQuotaSnap = updates.serviceId === 'pagi' ? pagiQuotaSnap : soreQuotaSnap;

      if (!isEmailMigrated) {
        tx.update(oldRegRef, {
          fullName: updates.fullName,
          phone: storedPhone,
          serviceId: updates.serviceId,
          seatCount: updates.seatCount,
          companions: updates.companions,
          checkedIn: updates.checkedIn,
        });

        if (liveOldServiceId !== updates.serviceId && oldLockSnap.exists()) {
          tx.update(oldLockRef, {
            serviceId: updates.serviceId,
          });
        }
      } else if (newRegRef && newLockRef) {
        tx.delete(oldRegRef);
        if (oldLockSnap.exists()) {
          tx.delete(oldLockRef);
        }
        tx.set(newRegRef, {
          emailHash: nextHash,
          email: nextEffectiveEmail,
          fullName: updates.fullName,
          phone: storedPhone,
          serviceId: updates.serviceId,
          seatCount: updates.seatCount,
          companions: updates.companions,
          ticketCode: persistedTicketCode,
          checkedIn: updates.checkedIn,
          createdAt: serverTimestamp(),
        });
        tx.set(newLockRef, {
          emailHash: nextHash,
          serviceId: updates.serviceId,
          createdAt: serverTimestamp(),
        });
      }

      if (quotaDelta.sameSession) {
        if (liveOldSeatCount !== updates.seatCount || isEmailMigrated) {
          if (targetQuotaSnap.exists()) {
            tx.update(targetQuotaRef, {
              bookedSeats: quotaDelta.newBookedNext,
              lastRegistrationHash: isEmailMigrated ? nextHash : '',
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(targetQuotaRef, {
              serviceId: updates.serviceId,
              capacity: EVENT_INFO.defaultCapacityPerSession,
              bookedSeats: quotaDelta.newBookedNext,
              isOpen: true,
              lastRegistrationHash: isEmailMigrated ? nextHash : '',
              updatedAt: serverTimestamp(),
            });
          }
        }
      } else {
        if (oldQuotaSnap.exists()) {
          tx.update(oldQuotaRef, {
            bookedSeats: quotaDelta.oldBookedNext,
            lastRegistrationHash: '',
            updatedAt: serverTimestamp(),
          });
        }
        if (targetQuotaSnap.exists()) {
          tx.update(targetQuotaRef, {
            bookedSeats: quotaDelta.newBookedNext,
            lastRegistrationHash: isEmailMigrated ? nextHash : '',
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(targetQuotaRef, {
            serviceId: updates.serviceId,
            capacity: EVENT_INFO.defaultCapacityPerSession,
            bookedSeats: quotaDelta.newBookedNext,
            isOpen: true,
            lastRegistrationHash: isEmailMigrated ? nextHash : '',
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    const updatedRecord: RegistrationRecord = {
      emailHash: nextHash,
      email: nextEffectiveEmail,
      fullName: updates.fullName,
      phone: updates.phone || OPTIONAL_PLACEHOLDER_PHONE,
      serviceId: updates.serviceId,
      seatCount: updates.seatCount,
      companions: updates.companions,
      ticketCode: persistedTicketCode,
      checkedIn: updates.checkedIn,
      createdAtMs: persistedCreatedAtMs,
    };

    appendLocalNameCache(
      {
        emailHash: updatedRecord.emailHash,
        fullName: updatedRecord.fullName,
        companions: updatedRecord.companions,
        phone: updatedRecord.phone,
      },
      original.emailHash
    );

    return updatedRecord;
  } catch (error) {
    if (error instanceof DuplicateEmailError || error instanceof QuotaFullError) {
      throw error;
    }
    if (error instanceof Error && error.message.includes('tidak lagi ditemukan')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `registrations/${original.emailHash}`);
  }
}

export interface DeleteRegistrationOptions {
  suppressContentKey?: boolean;
}

export async function deleteRegistrationAndReleaseSeats(
  record: RegistrationRecord,
  options: DeleteRegistrationOptions = {}
): Promise<string[]> {
  const regRef = doc(db, 'registrations', record.emailHash);
  const lockRef = doc(db, 'emailLocks', record.emailHash);
  const deletedLockRef = doc(db, 'deletedSheetLocks', record.emailHash);
  const quotaRef = doc(db, 'serviceQuotas', record.serviceId);
  const writtenHashes = [record.emailHash];
  const contentHash = options.suppressContentKey
    ? await computeSheetContentSuppressionHash(record.serviceId, record.fullName, record.phone)
    : null;
  const contentDeletedLockRef =
    contentHash && contentHash !== record.emailHash
      ? doc(db, 'deletedSheetLocks', contentHash)
      : null;

  if (contentDeletedLockRef && contentHash) {
    writtenHashes.push(contentHash);
  }

  try {
    await runTransaction(db, async (tx) => {
      const quotaSnap = await tx.get(quotaRef);
      tx.delete(regRef);
      tx.delete(lockRef);
      tx.set(deletedLockRef, {
        lockHash: record.emailHash,
        deletedAt: serverTimestamp(),
      });
      if (contentDeletedLockRef && contentHash) {
        tx.set(contentDeletedLockRef, {
          lockHash: contentHash,
          deletedAt: serverTimestamp(),
        });
      }

      if (quotaSnap.exists()) {
        const currentBooked = Number(quotaSnap.data().bookedSeats ?? 0);
        const nextBooked = Math.max(0, currentBooked - record.seatCount);
        tx.update(quotaRef, {
          bookedSeats: nextBooked,
          lastRegistrationHash: '',
          updatedAt: serverTimestamp(),
        });
      }
    });
    return writtenHashes;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `registrations/${record.emailHash}`);
  }
}

export async function updateServiceQuotaAdmin(
  serviceId: ServiceId,
  updates: { isOpen: boolean; capacity: number; bookedSeats: number }
): Promise<void> {
  const quotaRef = doc(db, 'serviceQuotas', serviceId);
  const path = `serviceQuotas/${serviceId}`;
  try {
    const snap = await getDoc(quotaRef);
    const safeCapacity = Math.max(1, Math.min(2000, Math.round(updates.capacity)));
    const safeBooked = Math.max(0, Math.min(safeCapacity, Math.round(updates.bookedSeats)));

    if (snap.exists()) {
      await updateDoc(quotaRef, {
        isOpen: updates.isOpen,
        capacity: safeCapacity,
        bookedSeats: safeBooked,
        lastRegistrationHash: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(quotaRef, {
        serviceId,
        isOpen: updates.isOpen,
        capacity: safeCapacity,
        bookedSeats: safeBooked,
        lastRegistrationHash: '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
