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
import { EVENT_INFO, ServiceId } from '../constants/eventConfig';
import type { NameConflict } from '../utils/nameRegistry';
import {
  buildOptionalPlaceholderEmail,
  generateTicketCode,
  hashEmailSha256,
  RegistrationRecord,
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

export async function checkNamesRegisteredStrict(input: {
  fullName: string;
  companions: string[];
}): Promise<{ verified: boolean; conflicts: NameConflict[] }> {
  try {
    const res = await fetch('/api/registrations/check-names', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return { verified: false, conflicts: [] };
    }
    const body = (await res.json()) as { conflicts?: NameConflict[] };
    return {
      verified: true,
      conflicts: Array.isArray(body.conflicts) ? body.conflicts : [],
    };
  } catch {
    return { verified: false, conflicts: [] };
  }
}

export async function checkNamesRegistered(input: {
  fullName: string;
  companions: string[];
}): Promise<NameConflict[]> {
  const result = await checkNamesRegisteredStrict(input);
  return result.conflicts;
}

export async function commitRegisteredNamesToServer(record: RegistrationRecord): Promise<void> {
  const payload = JSON.stringify({
    emailHash: record.emailHash,
    fullName: record.fullName,
    companions: record.companions,
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch('/api/registrations/commit-names', {
        method: 'POST',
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
        phone: payload.phone,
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

export async function deleteRegistrationAndReleaseSeats(record: RegistrationRecord): Promise<void> {
  const regRef = doc(db, 'registrations', record.emailHash);
  const lockRef = doc(db, 'emailLocks', record.emailHash);
  const quotaRef = doc(db, 'serviceQuotas', record.serviceId);
  try {
    await runTransaction(db, async (tx) => {
      const quotaSnap = await tx.get(quotaRef);
      tx.delete(regRef);
      tx.delete(lockRef);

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
