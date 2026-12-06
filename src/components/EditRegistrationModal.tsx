import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Circle, Loader2, X } from 'lucide-react';
import { EVENT_INFO, SERVICE_LIST, SERVICES, ServiceId } from '../constants/eventConfig';
import {
  DuplicateEmailError,
  QuotaFullError,
  updateRegistrationAdmin,
} from '../services/registrationService';
import {
  buildNameIndexFromRecords,
  buildPhoneIndexFromRecords,
  findRegisteredNameConflicts,
  findRegisteredPhoneConflict,
  formatDuplicateNameWarning,
  formatDuplicatePhoneWarning,
  normalizePersonName,
  normalizePhoneKey,
} from '../utils/nameRegistry';
import {
  calculateQuotaSummary,
  computeAdminQuotaAdjustments,
  hasRealEmail,
  hasRealPhone,
  RegistrationRecord,
  resizeCompanionsList,
  ServiceQuotaState,
  validateAdminRegistrationEdit,
  ValidationErrors,
} from '../utils/registrationValidation';

interface EditRegistrationModalProps {
  record: RegistrationRecord;
  allRecords: RegistrationRecord[];
  quotas: Record<ServiceId, ServiceQuotaState>;
  onSaved: (updated: RegistrationRecord) => void;
  onClose: () => void;
}

export const EditRegistrationModal: React.FC<EditRegistrationModalProps> = ({
  record,
  allRecords,
  quotas,
  onSaved,
  onClose,
}) => {
  const [fullName, setFullName] = useState(record.fullName);
  const [email, setEmail] = useState(() => (hasRealEmail(record.email) ? record.email : ''));
  const [phone, setPhone] = useState(() => (hasRealPhone(record.phone) ? record.phone : ''));
  const [serviceId, setServiceId] = useState<ServiceId>(record.serviceId);
  const [seatCount, setSeatCount] = useState<number>(record.seatCount);
  const [companions, setCompanions] = useState<string[]>(() =>
    resizeCompanionsList(record.companions, record.seatCount)
  );
  const [checkedIn, setCheckedIn] = useState<boolean>(record.checkedIn);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const otherRecords = useMemo(
    () => allRecords.filter((item) => item.emailHash !== record.emailHash),
    [allRecords, record.emailHash]
  );
  const otherNameIndex = useMemo(() => buildNameIndexFromRecords(otherRecords), [otherRecords]);
  const otherPhoneIndex = useMemo(() => buildPhoneIndexFromRecords(otherRecords), [otherRecords]);

  const quotaDelta = useMemo(
    () =>
      computeAdminQuotaAdjustments(
        record.serviceId,
        record.seatCount,
        serviceId,
        seatCount,
        quotas
      ),
    [record.serviceId, record.seatCount, serviceId, seatCount, quotas]
  );

  const handleSeatCountChange = (nextSeats: number) => {
    setSeatCount(nextSeats);
    setCompanions((prev) => resizeCompanionsList(prev, nextSeats));
    setErrors((prev) => ({ ...prev, seatCount: undefined, companions: undefined }));
    setSubmitError(null);
  };

  const handleCompanionChange = (index: number, value: string) => {
    setCompanions((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
    setErrors((prev) => {
      if (!prev.companions?.[index]) return prev;
      const nextCompErrors = { ...prev.companions };
      delete nextCompErrors[index];
      return { ...prev, companions: nextCompErrors };
    });
    setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const validation = validateAdminRegistrationEdit(
      record,
      {
        fullName,
        email,
        phone,
        serviceId,
        seatCount,
        companions,
        checkedIn,
      },
      quotas
    );

    const nextErrors: ValidationErrors = { ...validation.errors };
    const sanitized = validation.sanitized;

    const cleanFullName = fullName.trim();
    const originalPrimaryNorm = normalizePersonName(record.fullName);
    const originalCompanionNorms = new Set(record.companions.map((c) => normalizePersonName(c)));
    const originalPhoneNorm = hasRealPhone(record.phone) ? normalizePhoneKey(record.phone) : '';

    const activeCompanions = companions.slice(0, Math.max(0, seatCount - 1));
    const nameConflicts = findRegisteredNameConflicts(
      {
        fullName: cleanFullName,
        companions: activeCompanions,
      },
      otherNameIndex
    );

    for (const conflict of nameConflicts) {
      if (conflict.field === 'fullName') {
        const currentNorm = normalizePersonName(conflict.inputName);
        if (currentNorm && currentNorm !== originalPrimaryNorm && !nextErrors.fullName) {
          nextErrors.fullName = formatDuplicateNameWarning(conflict);
        }
      } else if (conflict.field === 'companion' && conflict.companionIndex !== undefined) {
        const currentNorm = normalizePersonName(conflict.inputName);
        if (
          currentNorm &&
          !originalCompanionNorms.has(currentNorm) &&
          !nextErrors.companions?.[conflict.companionIndex]
        ) {
          nextErrors.companions = {
            ...(nextErrors.companions ?? {}),
            [conflict.companionIndex]: formatDuplicateNameWarning(conflict),
          };
        }
      }
    }

    const cleanPhone = phone.trim();
    if (cleanPhone && !nextErrors.phone) {
      const currentPhoneNorm = normalizePhoneKey(cleanPhone);
      if (currentPhoneNorm && currentPhoneNorm !== originalPhoneNorm) {
        const phoneConflict = findRegisteredPhoneConflict(cleanPhone, otherPhoneIndex);
        if (phoneConflict) {
          nextErrors.phone = formatDuplicatePhoneWarning(phoneConflict);
        }
      }
    }

    const hasAnyError =
      Boolean(nextErrors.fullName) ||
      Boolean(nextErrors.email) ||
      Boolean(nextErrors.phone) ||
      Boolean(nextErrors.serviceId) ||
      Boolean(nextErrors.seatCount) ||
      Boolean(nextErrors.general) ||
      Boolean(nextErrors.companions && Object.keys(nextErrors.companions).length > 0);

    if (hasAnyError || !sanitized) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      const updated = await updateRegistrationAdmin(record, sanitized);
      onSaved(updated);
    } catch (err) {
      if (err instanceof DuplicateEmailError) {
        setErrors((prev) => ({
          ...prev,
          email: 'Alamat email ini sudah digunakan oleh pendaftar lain.',
        }));
      } else if (err instanceof QuotaFullError) {
        setSubmitError(err.message);
      } else {
        const rawMsg =
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan perubahan data peserta. Silakan coba lagi.';
        let displayMsg = rawMsg;
        if (rawMsg.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(rawMsg) as { error?: unknown };
            if (typeof parsed.error === 'string' && parsed.error.trim()) {
              displayMsg = parsed.error.toLowerCase().includes('insufficient permissions')
                ? 'Izin penyimpanan database ditolak. Pastikan Anda masuk sebagai panitia dan muat ulang halaman lalu coba lagi.'
                : parsed.error;
            }
          } catch {
            // Keep raw message if not valid JSON
          }
        }
        setSubmitError(displayMsg);
      }
    } finally {
      setSaving(false);
    }
  };

  const quotaChangeHint = useMemo(() => {
    if (quotaDelta.sameSession) {
      const diff = seatCount - record.seatCount;
      if (diff === 0) return null;
      if (diff > 0) {
        return `Menambah ${diff} kursi pada ${SERVICES[serviceId].shortLabel}.`;
      }
      return `Mengembalikan ${Math.abs(diff)} kursi ke kuota ${SERVICES[serviceId].shortLabel}.`;
    }
    return `Memindahkan ${record.seatCount} kursi dari ${SERVICES[record.serviceId].shortLabel} dan memesan ${seatCount} kursi pada ${SERVICES[serviceId].shortLabel}.`;
  }, [quotaDelta.sameSession, seatCount, record.seatCount, record.serviceId, serviceId]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-registration-title"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-2xl w-full my-8 overflow-hidden shadow-lg">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E6DFD3] bg-[#FAF8F4] flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs font-semibold text-[#785927] mb-0.5">
              Kode Tiket · {record.ticketCode}
            </p>
            <h2
              id="edit-registration-title"
              className="font-serif text-xl font-semibold text-[#14362A]"
            >
              Edit Data Peserta
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup form edit"
            className="p-1.5 rounded-lg text-[#78716C] hover:text-[#1C1917] hover:bg-[#ECE7DE] transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} noValidate className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {submitError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B] flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">{submitError}</p>
            </div>
          )}

          {/* Full Name */}
          <div>
            <label
              htmlFor="edit-full-name"
              className="block text-sm font-semibold text-[#1C1917] mb-1.5"
            >
              Nama Lengkap Pendaftar <span className="text-[#991B1B]">*</span>
            </label>
            <input
              id="edit-full-name"
              type="text"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }));
              }}
              maxLength={120}
              className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] focus:outline-none focus:ring-2 ${
                errors.fullName
                  ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/20'
                  : 'border-[#D6CEBE] focus:border-[#14362A] focus:ring-[#14362A]/20'
              }`}
            />
            {errors.fullName && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-[#991B1B]">
                {errors.fullName}
              </p>
            )}
          </div>

          {/* Email & Phone Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="edit-email"
                className="block text-sm font-semibold text-[#1C1917] mb-1.5"
              >
                Alamat Email <span className="text-xs font-normal text-[#78716C]">(Opsional)</span>
              </label>
              <input
                id="edit-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
                }}
                placeholder="Kosongkan jika tidak ada"
                maxLength={150}
                className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:ring-2 ${
                  errors.email
                    ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/20'
                    : 'border-[#D6CEBE] focus:border-[#14362A] focus:ring-[#14362A]/20'
                }`}
              />
              {errors.email && (
                <p role="alert" className="mt-1.5 text-xs font-medium text-[#991B1B]">
                  {errors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-phone"
                className="block text-sm font-semibold text-[#1C1917] mb-1.5"
              >
                Nomor WhatsApp / HP{' '}
                <span className="text-xs font-normal text-[#78716C]">(Opsional)</span>
              </label>
              <input
                id="edit-phone"
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }));
                }}
                placeholder="Contoh: 081234567890"
                maxLength={20}
                className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:ring-2 ${
                  errors.phone
                    ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/20'
                    : 'border-[#D6CEBE] focus:border-[#14362A] focus:ring-[#14362A]/20'
                }`}
              />
              {errors.phone ? (
                <p role="alert" className="mt-1.5 text-xs font-medium text-[#991B1B]">
                  {errors.phone}
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-[#78716C]">
                  Jika diisi, wajib diawali angka 0 (misal 0812...).
                </p>
              )}
            </div>
          </div>

          {/* Service Session Picker */}
          <div>
            <p className="block text-sm font-semibold text-[#1C1917] mb-2">
              Sesi Ibadah <span className="text-[#991B1B]">*</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SERVICE_LIST.map((srv) => {
                const quota = quotas[srv.id];
                const { remaining } = calculateQuotaSummary(quota);
                const selected = serviceId === srv.id;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setServiceId(srv.id);
                      setErrors((prev) => ({ ...prev, serviceId: undefined, seatCount: undefined }));
                      setSubmitError(null);
                    }}
                    className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#14362A] text-white border-[#14362A]'
                        : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:border-[#14362A]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{srv.shortLabel}</span>
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          selected ? 'text-[#E6DFD3]' : 'text-[#78716C]'
                        }`}
                      >
                        Sisa {remaining} kursi
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
            {errors.serviceId && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-[#991B1B]">
                {errors.serviceId}
              </p>
            )}
          </div>

          {/* Seat Count Picker */}
          <div>
            <p className="block text-sm font-semibold text-[#1C1917] mb-2">
              Total Jumlah Orang (Termasuk Pendaftar) <span className="text-[#991B1B]">*</span>
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {Array.from(
                { length: EVENT_INFO.maxSeatsPerRegistration },
                (_, index) => index + 1
              ).map((count) => {
                const selected = seatCount === count;
                return (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSeatCountChange(count)}
                    className={`py-2.5 px-2 rounded-lg border text-center transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#14362A] text-white border-[#14362A]'
                        : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:border-[#14362A]'
                    }`}
                  >
                    <span className="block text-sm font-semibold tabular-nums">{count} Orang</span>
                    <span
                      className={`block text-[11px] ${
                        selected ? 'text-[#E6DFD3]' : 'text-[#78716C]'
                      }`}
                    >
                      {count === 1 ? 'Sendiri' : `+${count - 1}`}
                    </span>
                  </button>
                );
              })}
            </div>
            {errors.seatCount && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-[#991B1B]">
                {errors.seatCount}
              </p>
            )}
          </div>

          {/* Companions Inputs */}
          {seatCount > 1 && (
            <div className="p-4 rounded-lg bg-[#FAF8F4] border border-[#E6DFD3] space-y-3">
              <p className="text-xs font-semibold text-[#14362A]">
                Nama Anggota Rombongan ({seatCount - 1} orang pendamping)
              </p>
              <div className="space-y-3">
                {companions.map((compName, idx) => (
                  <div key={idx}>
                    <label
                      htmlFor={`edit-companion-${idx}`}
                      className="block text-xs font-medium text-[#44403C] mb-1"
                    >
                      Pendamping {idx + 1} <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id={`edit-companion-${idx}`}
                      type="text"
                      value={compName}
                      onChange={(e) => handleCompanionChange(idx, e.target.value)}
                      placeholder={`Nama lengkap pendamping ke-${idx + 1}`}
                      maxLength={120}
                      className={`w-full px-3.5 py-2 text-sm rounded-lg border bg-white text-[#1C1917] focus:outline-none focus:ring-2 ${
                        errors.companions?.[idx]
                          ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/20'
                          : 'border-[#D6CEBE] focus:border-[#14362A] focus:ring-[#14362A]/20'
                      }`}
                    />
                    {errors.companions?.[idx] && (
                      <p role="alert" className="mt-1 text-xs font-medium text-[#991B1B]">
                        {errors.companions[idx]}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Check-In Status & Quota Summary */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div>
              <p className="text-xs font-semibold text-[#1C1917] mb-1">Status Check-In Usher</p>
              <button
                type="button"
                aria-pressed={checkedIn}
                onClick={() => setCheckedIn((prev) => !prev)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                  checkedIn
                    ? 'bg-[#14362A] text-white border-[#14362A]'
                    : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:border-[#14362A]'
                }`}
              >
                {checkedIn ? (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Circle className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{checkedIn ? 'Sudah Hadir (Check-In)' : 'Belum Hadir'}</span>
              </button>
            </div>

            {quotaChangeHint && (
              <p className="text-xs text-[#785927] bg-[#FAF8F4] border border-[#E6DFD3] rounded-lg px-3 py-2 max-w-sm">
                {quotaChangeHint}
              </p>
            )}
          </div>

          {/* Action Footer */}
          <div className="pt-4 border-t border-[#E6DFD3] flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <span>Simpan Perubahan</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
