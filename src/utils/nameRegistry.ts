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
  phone?: string;
}

export interface NameConflict {
  field: 'fullName' | 'companion';
  companionIndex?: number;
  inputName: string;
  registeredBy: string;
  role: 'primary' | 'companion';
}

export interface PhoneRegistryEntry {
  normalizedPhone: string;
  registeredBy: string;
  sourceEmailHash?: string;
}

export interface PhoneConflict {
  inputPhone: string;
  registeredBy: string;
}

const PLACEHOLDER_COMPANION_REGEX =
  /^(pendamping(?:\s+\d+)?|tamu(?:\s+\d+)?|-+|sendiri|tidak\s+ada|none|kosong|suami|istri|anak|oma|opa)$/i;

const LEADING_HONORIFIC_REGEX =
  /^(?:bpk|bapak|ibu|pak|bu|sdr|sdri|om|tante|oma|opa|koko|cece|ko|ce|bp)\.?\s+/i;

const HONORIFIC_LIST_REGEX =
  /^(?:(?:bpk|bapak|ibu|pak|bu|sdr|sdri|om|tante|oma|opa|koko|cece|ko|ce|bp)\.?\s+)+/i;

export function normalizePersonName(rawName: string): string {
  return rawName
    .trim()
    .replace(/^[\s\-•*,.:;'"()]+|[\s\-•*,.:;'"()]+$/g, '')
    .replace(/\s*\.\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function stripLeadingHonorific(rawName: string): string {
  const normalized = normalizePersonName(rawName);
  return normalized.replace(HONORIFIC_LIST_REGEX, '').trim();
}

export function isPlaceholderCompanionName(rawName: string): boolean {
  const normalized = normalizePersonName(rawName);
  if (normalized.length < 2) return true;
  return PLACEHOLDER_COMPANION_REGEX.test(normalized);
}

/**
 * Extracts normalized keys from a stored primary/companion name, including
 * split segments from legacy separators (e.g., "Ella - Levi - tegar - dedik"),
 * parenthetical removals (e.g., "ibu Wiesye elly ( oma )"), and honorific-stripped
 * variants (e.g., "Bpk. Budhi Hartono" -> "budhi hartono").
 */
export function extractIndexableNameKeys(rawName: string): string[] {
  const cleaned = String(rawName ?? '').replace(/^[\s\-•*']+/, '').trim();
  if (!cleaned) return [];

  const keys = new Set<string>();

  const addVariantsForFragment = (fragment: string) => {
    const trimmedFrag = fragment.trim();
    if (!trimmedFrag) return;

    const fullKey = normalizePersonName(trimmedFrag);
    if (fullKey.length >= 2 && !isPlaceholderCompanionName(trimmedFrag)) {
      keys.add(fullKey);
    }

    // Also strip parenthetical notes like "( oma )" or "(kel. devi natalia)"
    const withoutParens = trimmedFrag.replace(/\([^)]*\)/g, ' ').trim();
    const withoutParensKey = normalizePersonName(withoutParens);
    if (withoutParensKey.length >= 2 && !isPlaceholderCompanionName(withoutParens)) {
      keys.add(withoutParensKey);
    }

    // Strip honorifics ("Bpk. Budhi Hartono" -> "budhi hartono")
    const candidates = [trimmedFrag, withoutParens];
    for (const cand of candidates) {
      if (LEADING_HONORIFIC_REGEX.test(cand.trim())) {
        const stripped = stripLeadingHonorific(cand);
        if (stripped.length >= 2 && !isPlaceholderCompanionName(stripped)) {
          keys.add(stripped);
        }
      }
    }
  };

  addVariantsForFragment(cleaned);

  // Split any multi-person entries using common separators including " - ", "/", ",", ";", newlines, "&", "dan"
  const segments = cleaned
    .split(/[,;\n]+|\s+-\s+|\s*\/\s*|\s+&\s+|\s+dan\s+/i)
    .map((s) => s.replace(/^[\s\-•*]+/, '').trim())
    .filter((s) => s.length >= 2);

  if (segments.length > 1) {
    for (const seg of segments) {
      addVariantsForFragment(seg);
    }
  }

  return Array.from(keys);
}

function getLookupKeysForInput(rawInput: string): string[] {
  const keys = new Set<string>();
  const primary = normalizePersonName(rawInput);
  if (primary.length >= 2 && !isPlaceholderCompanionName(rawInput)) {
    keys.add(primary);
    const noHonorific = stripLeadingHonorific(rawInput);
    if (noHonorific.length >= 2 && !isPlaceholderCompanionName(noHonorific)) {
      keys.add(noHonorific);
    }
  }
  return Array.from(keys);
}

export function buildNameIndexFromRecords(
  records: NameSourceRecord[]
): Map<string, NameRegistryEntry> {
  const index = new Map<string, NameRegistryEntry>();

  for (const rec of records) {
    const primaryDisplay = rec.fullName.trim().replace(/\s+/g, ' ');
    const primaryKeys = extractIndexableNameKeys(primaryDisplay);
    for (const key of primaryKeys) {
      if (!index.has(key)) {
        index.set(key, {
          normalizedName: key,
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
        const compKeys = extractIndexableNameKeys(compDisplay);
        for (const compKey of compKeys) {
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
  }

  return index;
}

export function findRegisteredNameConflicts(
  input: { fullName: string; companions: string[] },
  registry: Map<string, NameRegistryEntry>
): NameConflict[] {
  const conflicts: NameConflict[] = [];

  const primaryTrimmed = input.fullName.trim().replace(/\s+/g, ' ');
  for (const key of getLookupKeysForInput(primaryTrimmed)) {
    const match = registry.get(key);
    if (match) {
      conflicts.push({
        field: 'fullName',
        inputName: primaryTrimmed,
        registeredBy: match.registeredBy,
        role: match.role,
      });
      break;
    }
  }

  input.companions.forEach((rawComp, idx) => {
    const compTrimmed = rawComp.trim().replace(/\s+/g, ' ');
    for (const key of getLookupKeysForInput(compTrimmed)) {
      const match = registry.get(key);
      if (match) {
        conflicts.push({
          field: 'companion',
          companionIndex: idx,
          inputName: compTrimmed,
          registeredBy: match.registeredBy,
          role: match.role,
        });
        break;
      }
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
  const primaryKey = stripLeadingHonorific(primaryDisplay) || normalizePersonName(primaryDisplay);
  const seenCompanionKeys = new Map<string, number>();

  companions.forEach((rawComp, idx) => {
    const compDisplay = rawComp.trim().replace(/\s+/g, ' ');
    const compKey = stripLeadingHonorific(compDisplay) || normalizePersonName(compDisplay);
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

export function normalizePhoneKey(rawPhone: string): string {
  const digitsOnly = String(rawPhone ?? '').replace(/\D/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 17) {
    return '';
  }

  let normalized = digitsOnly;
  if (normalized.startsWith('62') && normalized.length >= 9) {
    normalized = `0${normalized.slice(2)}`;
  } else if (!normalized.startsWith('0') && /^[1-9]/.test(normalized)) {
    normalized = `0${normalized}`;
  }

  if (normalized.length < 8 || normalized.length > 16 || /^0+$/.test(normalized)) {
    return '';
  }

  return normalized;
}

export function buildPhoneIndexFromRecords(
  records: NameSourceRecord[]
): Map<string, PhoneRegistryEntry> {
  const index = new Map<string, PhoneRegistryEntry>();

  for (const rec of records) {
    const phoneKey = normalizePhoneKey(rec.phone ?? '');
    if (!phoneKey) continue;

    const registeredBy = rec.fullName.trim().replace(/\s+/g, ' ');
    if (registeredBy.length < 2) continue;

    if (!index.has(phoneKey)) {
      index.set(phoneKey, {
        normalizedPhone: phoneKey,
        registeredBy,
        sourceEmailHash: rec.emailHash,
      });
    }
  }

  return index;
}

export function findRegisteredPhoneConflict(
  rawPhone: string,
  phoneIndex: Map<string, PhoneRegistryEntry>
): PhoneConflict | null {
  const trimmed = String(rawPhone ?? '').trim();
  const phoneKey = normalizePhoneKey(trimmed);
  if (!phoneKey) return null;

  const match = phoneIndex.get(phoneKey);
  if (!match) return null;

  return {
    inputPhone: trimmed,
    registeredBy: match.registeredBy,
  };
}

export function formatDuplicatePhoneWarning(conflict: PhoneConflict): string {
  return `Nomor telepon "${conflict.inputPhone}" sudah didaftarkan oleh pendaftar ${conflict.registeredBy} dan tidak dapat didaftarkan lagi.`;
}

