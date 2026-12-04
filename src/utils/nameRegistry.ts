export interface NameRegistryEntry {
  normalizedName: string;
  originalName: string;
  registeredBy: string;
  role: 'primary' | 'companion';
  sourceEmailHash?: string;
}

export interface NameSourceRecord {
  emailHash?: string;
  fullName: string;
  companions: string[];
}

export interface NameConflict {
  field: 'fullName' | 'companion';
  companionIndex?: number;
  inputName: string;
  registeredBy: string;
  role: 'primary' | 'companion';
}

const PLACEHOLDER_COMPANION_REGEX = /^(pendamping(?:\s+\d+)?|tamu(?:\s+\d+)?|-+|sendiri|tidak\s+ada|none|kosong)$/i;

export function normalizePersonName(rawName: string): string {
  return rawName.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isPlaceholderCompanionName(rawName: string): boolean {
  const normalized = normalizePersonName(rawName);
  if (normalized.length < 2) return true;
  return PLACEHOLDER_COMPANION_REGEX.test(normalized);
}

export function buildNameIndexFromRecords(
  records: NameSourceRecord[]
): Map<string, NameRegistryEntry> {
  const index = new Map<string, NameRegistryEntry>();

  for (const rec of records) {
    const primaryDisplay = rec.fullName.trim().replace(/\s+/g, ' ');
    const primaryKey = normalizePersonName(primaryDisplay);
    if (primaryKey.length >= 2 && !isPlaceholderCompanionName(primaryDisplay)) {
      if (!index.has(primaryKey)) {
        index.set(primaryKey, {
          normalizedName: primaryKey,
          originalName: primaryDisplay,
          registeredBy: primaryDisplay,
          role: 'primary',
          sourceEmailHash: rec.emailHash,
        });
      }
    }

    if (Array.isArray(rec.companions)) {
      for (const rawComp of rec.companions) {
        const compDisplay = String(rawComp ?? '').trim().replace(/\s+/g, ' ');
        if (isPlaceholderCompanionName(compDisplay)) {
          continue;
        }
        const compKey = normalizePersonName(compDisplay);
        if (!index.has(compKey)) {
          index.set(compKey, {
            normalizedName: compKey,
            originalName: compDisplay,
            registeredBy: primaryDisplay || compDisplay,
            role: 'companion',
            sourceEmailHash: rec.emailHash,
          });
        }
      }
    }
  }

  return index;
}

export function findRegisteredNameConflicts(
  input: { fullName: string; companions: string[] },
  registry: Map<string, NameRegistryEntry>
): NameConflict[] {
  const conflicts: NameConflict[] = [];

  const primaryTrimmed = input.fullName.trim().replace(/\s+/g, ' ');
  const primaryKey = normalizePersonName(primaryTrimmed);
  if (primaryKey.length >= 2 && !isPlaceholderCompanionName(primaryTrimmed)) {
    const match = registry.get(primaryKey);
    if (match) {
      conflicts.push({
        field: 'fullName',
        inputName: primaryTrimmed,
        registeredBy: match.registeredBy,
        role: match.role,
      });
    }
  }

  input.companions.forEach((rawComp, idx) => {
    const compTrimmed = rawComp.trim().replace(/\s+/g, ' ');
    const compKey = normalizePersonName(compTrimmed);
    if (compKey.length < 2 || isPlaceholderCompanionName(compTrimmed)) {
      return;
    }
    const match = registry.get(compKey);
    if (match) {
      conflicts.push({
        field: 'companion',
        companionIndex: idx,
        inputName: compTrimmed,
        registeredBy: match.registeredBy,
        role: match.role,
      });
    }
  });

  return conflicts;
}

export function formatDuplicateNameWarning(conflict: NameConflict): string {
  return `Nama "${conflict.inputName}" sudah didaftarkan oleh pendaftar ${conflict.registeredBy} dan tidak dapat didaftarkan lagi.`;
}

export function findIntraFormDuplicateNames(
  fullName: string,
  companions: string[]
): Record<number, string> {
  const errors: Record<number, string> = {};
  const primaryDisplay = fullName.trim().replace(/\s+/g, ' ');
  const primaryKey = normalizePersonName(primaryDisplay);
  const seenCompanionKeys = new Map<string, number>();

  companions.forEach((rawComp, idx) => {
    const compDisplay = rawComp.trim().replace(/\s+/g, ' ');
    const compKey = normalizePersonName(compDisplay);
    if (compKey.length < 2 || isPlaceholderCompanionName(compDisplay)) {
      return;
    }

    if (primaryKey.length >= 2 && compKey === primaryKey) {
      errors[idx] = `Nama "${compDisplay}" sama dengan nama pendaftar utama (${primaryDisplay}). Tidak perlu menuliskan ulang nama Anda sendiri di kolom pendamping.`;
      return;
    }

    const firstIdx = seenCompanionKeys.get(compKey);
    if (firstIdx !== undefined) {
      errors[idx] = `Nama "${compDisplay}" sudah diisi pada Pendamping ${firstIdx + 1}. Setiap pendamping harus berbeda.`;
      return;
    }

    seenCompanionKeys.set(compKey, idx);
  });

  return errors;
}
