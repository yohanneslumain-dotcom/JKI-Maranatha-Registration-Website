import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, Plus, Trash2, Users } from 'lucide-react';
import { EVENT_INFO, SERVICE_LIST, SERVICES, ServiceId } from '../constants/eventConfig';
import {
  calculateQuotaSummary,
  EMAIL_REGEX,
  RegistrationRecord,
  resizeCompanionsList,
  ServiceQuotaState,
  validatePhoneInput,
  validateRegistrationInput,
  ValidationErrors,
} from '../utils/registrationValidation';
import {
  checkEmailRegistered,
  checkNamesRegisteredStrict,
  commitRegisteredNamesToServer,
  DuplicateEmailError,
  QuotaFullError,
  submitChristmasRegistration,
} from '../services/registrationService';
import {
  findIntraFormDuplicateNames,
  formatDuplicateNameWarning,
  formatDuplicatePhoneWarning,
  NameConflict,
  PhoneConflict,
} from '../utils/nameRegistry';
import { SessionClosedStamp } from './SessionClosedStamp';

interface RegistrationFormProps {
  quotas: Record<ServiceId, ServiceQuotaState>;
  selectedServiceId: ServiceId | '';
  onServiceChange: (serviceId: ServiceId | '') => void;
  onSuccess: (record: RegistrationRecord) => void;
}

const EXTRA_COMPANION_OPTIONS = [1, 2, 3, 4] as const;

export const RegistrationForm: React.FC<RegistrationFormProps> = ({
  quotas,
  selectedServiceId,
  onServiceChange,
  onSuccess,
}) => {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [seatCount, setSeatCount] = useState<number>(1);
  const [companions, setCompanions] = useState<string[]>([]);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [activeDbConflicts, setActiveDbConflicts] = useState<NameConflict[]>([]);
  const [activePhoneConflict, setActivePhoneConflict] = useState<PhoneConflict | null>(null);
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [checkingNames, setCheckingNames] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const nameCheckSeqRef = useRef(0);

  const duplicateNameNotice = useMemo(
    () =>
      activeDbConflicts.length > 0
        ? activeDbConflicts.map((c) => formatDuplicateNameWarning(c)).join(' ')
        : null,
    [activeDbConflicts]
  );

  const duplicatePhoneNotice = useMemo(
    () => (activePhoneConflict ? formatDuplicatePhoneWarning(activePhoneConflict) : null),
    [activePhoneConflict]
  );

  const allSessionsClosed =
    !calculateQuotaSummary(quotas.pagi).isAvailable &&
    !calculateQuotaSummary(quotas.sore).isAvailable;

  useEffect(() => {
    if (!selectedServiceId) return;
    const summary = calculateQuotaSummary(quotas[selectedServiceId]);
    if (!summary.isAvailable) {
      onServiceChange('');
      setErrors((prev) => ({
        ...prev,
        serviceId: summary.isFull
          ? 'Sesi yang Anda pilih baru saja mencapai kuota maksimal dan ditutup otomatis. Silakan pilih sesi lain yang tersedia.'
          : 'Sesi yang Anda pilih saat ini telah ditutup. Silakan pilih sesi lain yang tersedia.',
      }));
    }
  }, [quotas, selectedServiceId, onServiceChange]);

  const applyNameConflicts = (
    conflicts: NameConflict[],
    baseErrors: ValidationErrors = {}
  ): { hasConflicts: boolean; nextErrors: ValidationErrors; summaryNotice: string | null } => {
    if (conflicts.length === 0) {
      return { hasConflicts: false, nextErrors: baseErrors, summaryNotice: null };
    }

    const nextErrors: ValidationErrors = {
      ...baseErrors,
      companions: baseErrors.companions ? { ...baseErrors.companions } : undefined,
    };
    const messages: string[] = [];

    for (const conflict of conflicts) {
      const warning = formatDuplicateNameWarning(conflict);
      messages.push(warning);
      if (conflict.field === 'fullName') {
        nextErrors.fullName = warning;
      } else if (typeof conflict.companionIndex === 'number') {
        if (!nextErrors.companions) nextErrors.companions = {};
        nextErrors.companions[conflict.companionIndex] = warning;
      }
    }

    const summaryNotice = messages.join(' ');
    return {
      hasConflicts: true,
      nextErrors,
      summaryNotice,
    };
  };

  const runLiveNameCheck = useCallback(
    async (targetFullName: string, targetCompanions: string[], targetPhone: string) => {
      const seq = ++nameCheckSeqRef.current;
      const hasPrimary = targetFullName.trim().length >= 2;
      const hasCompanions = targetCompanions.some((c) => c.trim().length >= 2);
      const phoneDigits = targetPhone.replace(/\D/g, '');
      const hasPhoneDigits = phoneDigits.length >= 8 && !/^0+$/.test(phoneDigits);
      const intraDuplicates = findIntraFormDuplicateNames(targetFullName, targetCompanions);

      if (!hasPrimary && !hasCompanions && !hasPhoneDigits) {
        setActiveDbConflicts([]);
        setActivePhoneConflict(null);
        return;
      }

      setCheckingNames(true);
      try {
        const result = await checkNamesRegisteredStrict({
          fullName: targetFullName,
          companions: targetCompanions,
          phone: hasPhoneDigits ? targetPhone : undefined,
        });
        if (seq !== nameCheckSeqRef.current) return;

        setActiveDbConflicts(result.conflicts);
        setActivePhoneConflict(result.phoneConflict);
        setErrors((prev) => {
          const cleanedCompanions: Record<number, string> = {};
          if (prev.companions) {
            for (const [k, v] of Object.entries(prev.companions)) {
              if (
                v &&
                !v.includes('sudah didaftarkan oleh pendaftar') &&
                !v.includes('sama dengan nama pendaftar utama') &&
                !v.includes('sudah diisi pada Pendamping')
              ) {
                cleanedCompanions[Number(k)] = v;
              }
            }
          }
          for (const [idxStr, msg] of Object.entries(intraDuplicates)) {
            cleanedCompanions[Number(idxStr)] = msg;
          }

          let nextPhoneErr = prev.phone;
          if (result.phoneConflict) {
            nextPhoneErr = formatDuplicatePhoneWarning(result.phoneConflict);
          } else if (prev.phone && prev.phone.includes('sudah didaftarkan oleh pendaftar')) {
            nextPhoneErr = undefined;
          }

          const cleanedBase: ValidationErrors = {
            ...prev,
            fullName:
              prev.fullName && prev.fullName.includes('sudah didaftarkan oleh pendaftar')
                ? undefined
                : prev.fullName,
            phone: nextPhoneErr,
            companions:
              Object.keys(cleanedCompanions).length > 0 ? cleanedCompanions : undefined,
            general: undefined,
          };
          return applyNameConflicts(result.conflicts, cleanedBase).nextErrors;
        });
      } finally {
        if (seq === nameCheckSeqRef.current) {
          setCheckingNames(false);
        }
      }
    },
    []
  );

  // Instant debounced live duplicate check as the user types/pastes names or phone number
  useEffect(() => {
    const activeCompanions = seatCount > 1 ? companions.slice(0, seatCount - 1) : [];
    const hasPrimary = fullName.trim().length >= 2;
    const hasCompanions = activeCompanions.some((c) => c.trim().length >= 2);
    const phoneDigits = phone.replace(/\D/g, '');
    const hasPhoneDigits = phoneDigits.length >= 8 && !/^0+$/.test(phoneDigits);
    if (!hasPrimary && !hasCompanions && !hasPhoneDigits) {
      setActiveDbConflicts([]);
      setActivePhoneConflict(null);
      return;
    }

    const timer = window.setTimeout(() => {
      void runLiveNameCheck(fullName, activeCompanions, phone);
    }, 220);

    return () => window.clearTimeout(timer);
  }, [fullName, companions, seatCount, phone, runLiveNameCheck]);

  const handleSeatCountChange = (nextSeats: number) => {
    const nextList = resizeCompanionsList(companions, nextSeats);
    setSeatCount(nextSeats);
    setCompanions(nextList);
    setActiveDbConflicts((prev) =>
      prev.filter(
        (c) =>
          c.field === 'fullName' ||
          (typeof c.companionIndex === 'number' && c.companionIndex < nextSeats - 1)
      )
    );
    setErrors((prev) => ({
      ...prev,
      seatCount: undefined,
      companions: undefined,
      general: undefined,
    }));
  };

  const handleCompanionChange = (index: number, value: string) => {
    setCompanions((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
    setActiveDbConflicts((prev) =>
      prev.filter((c) => !(c.field === 'companion' && c.companionIndex === index))
    );
    if (errors.companions?.[index] || errors.general) {
      setErrors((prev) => {
        const nextComp = { ...(prev.companions || {}) };
        delete nextComp[index];
        return {
          ...prev,
          companions: Object.keys(nextComp).length > 0 ? nextComp : undefined,
          general: undefined,
        };
      });
    }
  };

  const handleRemoveCompanionRow = (index: number) => {
    if (seatCount <= 1) return;
    const nextCompanions = companions.filter((_, i) => i !== index);
    setCompanions(nextCompanions);
    setSeatCount(1 + nextCompanions.length);
    setActiveDbConflicts((prev) => prev.filter((c) => c.field === 'fullName'));
    setErrors((prev) => ({ ...prev, companions: undefined, general: undefined }));
  };

  const handleAddCompanionRow = () => {
    if (seatCount >= EVENT_INFO.maxSeatsPerRegistration) return;
    const nextSeats = seatCount + 1;
    setSeatCount(nextSeats);
    setCompanions((prev) => [...prev, '']);
  };

  const handleEmailBlur = async () => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !EMAIL_REGEX.test(trimmed)) {
      setDuplicateNotice(null);
      return;
    }
    setCheckingEmail(true);
    try {
      const res = await checkEmailRegistered(trimmed);
      if (res.exists) {
        const sessionText = res.serviceId ? ` pada ${SERVICES[res.serviceId].shortLabel}` : '';
        const msg = `Alamat email ${trimmed} sudah terdaftar sebelumnya${sessionText}. Setiap email hanya dapat digunakan untuk 1 kali pendaftaran.`;
        setDuplicateNotice(msg);
        setErrors((prev) => ({ ...prev, email: msg }));
      } else {
        setDuplicateNotice(null);
        setErrors((prev) => (prev.email === duplicateNotice ? { ...prev, email: undefined } : prev));
      }
    } catch {
      // Non-blocking on blur; atomic transaction on submit still enforces uniqueness
    } finally {
      setCheckingEmail(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const validation = validateRegistrationInput(
      {
        fullName,
        email,
        phone,
        serviceId: selectedServiceId,
        seatCount,
        companions,
      },
      quotas
    );

    if (!validation.valid || !validation.sanitized) {
      const activeCompanions = seatCount > 1 ? companions.slice(0, seatCount - 1) : [];
      const quickNameCheck = await checkNamesRegisteredStrict({
        fullName,
        companions: activeCompanions,
        phone,
      });
      if (quickNameCheck.verified && (quickNameCheck.conflicts.length > 0 || quickNameCheck.phoneConflict)) {
        setActiveDbConflicts(quickNameCheck.conflicts);
        setActivePhoneConflict(quickNameCheck.phoneConflict);
        const applied = applyNameConflicts(quickNameCheck.conflicts, validation.errors);
        setErrors({
          ...applied.nextErrors,
          phone:
            applied.nextErrors.phone ||
            (quickNameCheck.phoneConflict
              ? formatDuplicatePhoneWarning(quickNameCheck.phoneConflict)
              : undefined),
        });
      } else {
        setErrors(validation.errors);
      }
      return;
    }

    setSubmitting(true);
    try {
      const nameCheck = await checkNamesRegisteredStrict({
        fullName: validation.sanitized.fullName,
        companions: validation.sanitized.companions,
        phone: validation.sanitized.phone,
      });
      if (!nameCheck.verified) {
        setErrors({
          general:
            'Gagal memverifikasi ketersediaan nama dan nomor telepon ke database server. Mohon periksa koneksi Anda dan coba tekan Daftar lagi.',
        });
        return;
      }
      if (nameCheck.conflicts.length > 0 || nameCheck.phoneConflict) {
        setActiveDbConflicts(nameCheck.conflicts);
        setActivePhoneConflict(nameCheck.phoneConflict);
        const applied = applyNameConflicts(nameCheck.conflicts, {});
        const phoneMsg = nameCheck.phoneConflict
          ? formatDuplicatePhoneWarning(nameCheck.phoneConflict)
          : undefined;
        const summaryParts = [applied.summaryNotice, phoneMsg].filter(Boolean);
        setErrors({
          ...applied.nextErrors,
          phone: phoneMsg,
          general: summaryParts.join(' ') || 'Nama atau nomor telepon sudah terdaftar sebelumnya.',
        });
        return;
      }

      const record = await submitChristmasRegistration(validation.sanitized);
      await commitRegisteredNamesToServer(record);
      setDuplicateNotice(null);
      setActiveDbConflicts([]);
      setActivePhoneConflict(null);
      onSuccess(record);
    } catch (err) {
      if (err instanceof DuplicateEmailError) {
        const sessionInfo = err.registeredServiceId
          ? ` (${SERVICES[err.registeredServiceId].shortLabel})`
          : '';
        if (validation.sanitized.email) {
          const msg = `Alamat email ${validation.sanitized.email} sudah terdaftar sebelumnya${sessionInfo} dan tidak dapat mendaftar lagi.`;
          setDuplicateNotice(msg);
          setErrors({ email: msg, general: msg });
        } else {
          const phoneText = validation.sanitized.phone ? ` dan nomor ${validation.sanitized.phone}` : '';
          const msg = `Data pendaftaran atas nama ${validation.sanitized.fullName}${phoneText} sudah terdaftar sebelumnya${sessionInfo}.`;
          setErrors({ general: msg });
        }
      } else if (err instanceof QuotaFullError) {
        setErrors({ serviceId: err.message, general: err.message });
      } else {
        setErrors({
          general:
            'Gagal menyimpan pendaftaran. Mohon periksa koneksi internet Anda atau coba beberapa saat lagi.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const selectedServiceInfo = selectedServiceId ? SERVICES[selectedServiceId] : null;

  return (
    <section id="pendaftaran" className="scroll-mt-16 py-10 sm:py-14 lg:py-20 border-b border-[#E6DFD3]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-2">
            Formulir Pendaftaran Resmi
          </p>
          <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#14362A] mb-3">
            Daftarkan Kehadiran Anda
          </h2>
          <p className="text-sm sm:text-base text-[#57534E] leading-relaxed">
            Lengkapi data dan pilih sesi ibadah di bawah ini untuk menerima e-tiket secara langsung. Khusus 1 orang (datang sendiri), Langkah 03 tidak perlu diisi; alamat email dan nomor WhatsApp bersifat opsional.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          {/* Global error alert */}
          {errors.general && (
            <div
              role="alert"
              data-testid="form-error-banner"
              className="flex items-start gap-3 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold mb-0.5">Pendaftaran Tidak Dapat Diproses</p>
                <p>{errors.general}</p>
              </div>
            </div>
          )}

          {/* 3-Column Card Layout: Left (Data Pendaftar), Middle (Pilih 1 Sesi), Right (Kursi & Pendamping) */}
          <div
            data-testid="registration-cards-grid"
            className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch"
          >
            {/* Card 1 (Left): Data Pendaftar Utama */}
            <fieldset
              data-testid="card-registrant-data"
              className="bg-white border border-[#E6DFD3] rounded-xl p-6 flex flex-col gap-5"
            >
              <legend className="sr-only">01. Data Pendaftar Utama</legend>
              <div className="pb-3 border-b border-[#ECE7DE] lg:min-h-[4.25rem] flex flex-col justify-end">
                <p className="text-xs font-medium text-[#78716C] mb-1">
                  Langkah 01 · Wajib diisi
                </p>
                <h3 className="font-serif text-lg font-semibold text-[#14362A] leading-snug">
                  Data Pendaftar Utama
                </h3>
              </div>

              <div className="space-y-4 flex-1">
                <div>
                  <label
                    htmlFor="reg-full-name"
                    className="block text-sm font-semibold text-[#1C1917] mb-1.5"
                  >
                    Nama Lengkap <span className="text-[#991B1B]">*</span>
                  </label>
                  <input
                    id="reg-full-name"
                    name="fullName"
                    type="text"
                    required
                    maxLength={120}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setActiveDbConflicts((prev) => prev.filter((c) => c.field !== 'fullName'));
                      if (errors.fullName || errors.general) {
                        setErrors((prev) => ({ ...prev, fullName: undefined, general: undefined }));
                      }
                    }}
                    onBlur={() => {
                      const activeCompanions = seatCount > 1 ? companions.slice(0, seatCount - 1) : [];
                      void runLiveNameCheck(fullName, activeCompanions, phone);
                    }}
                    placeholder="Contoh: Yohanes Pratama"
                    aria-invalid={Boolean(errors.fullName)}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] transition-colors focus:outline-none focus:ring-2 focus:ring-[#14362A]/20 ${
                      errors.fullName
                        ? 'border-[#DC2626] bg-[#FEF2F2]/40'
                        : 'border-[#D6CEBE] focus:border-[#14362A]'
                    }`}
                  />
                  {errors.fullName && (
                    <p
                      role="alert"
                      data-testid="full-name-error"
                      className="mt-1.5 text-xs font-medium text-[#991B1B] flex items-start gap-1.5"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{errors.fullName}</span>
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="reg-email"
                    className="block text-sm font-semibold text-[#1C1917] mb-1.5"
                  >
                    Alamat Email{' '}
                    <span className="font-normal text-xs text-[#78716C]">(Opsional)</span>
                  </label>
                  <input
                    id="reg-email"
                    name="email"
                    type="email"
                    maxLength={150}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setDuplicateNotice(null);
                      if (errors.email) setErrors((prev) => ({ ...prev, email: undefined, general: undefined }));
                    }}
                    onBlur={handleEmailBlur}
                    placeholder="nama@email.com (boleh dikosongkan)"
                    aria-invalid={Boolean(errors.email)}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] transition-colors focus:outline-none focus:ring-2 focus:ring-[#14362A]/20 ${
                      errors.email
                        ? 'border-[#DC2626] bg-[#FEF2F2]/40'
                        : 'border-[#D6CEBE] focus:border-[#14362A]'
                    }`}
                  />
                  {checkingEmail ? (
                    <p className="mt-1.5 text-xs text-[#78716C]">Memeriksa ketersediaan email...</p>
                  ) : errors.email ? (
                    <p
                      role="alert"
                      data-testid="email-error"
                      className="mt-1.5 text-xs font-medium text-[#991B1B] flex items-start gap-1.5"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{errors.email}</span>
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-[#78716C]">
                      Opsional — isi jika ingin menerima E-Tiket QR via email (1 email untuk 1 kali pendaftaran).
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="reg-phone"
                    className="block text-sm font-semibold text-[#1C1917] mb-1.5"
                  >
                    Nomor WhatsApp / HP{' '}
                    <span className="font-normal text-xs text-[#78716C]">(Opsional)</span>
                  </label>
                  <input
                    id="reg-phone"
                    name="phone"
                    type="tel"
                    maxLength={20}
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPhone(val);
                      setActivePhoneConflict(null);
                      if (errors.phone) {
                        const nextPhoneErr = val.trim() ? validatePhoneInput(val) : undefined;
                        setErrors((prev) => ({ ...prev, phone: nextPhoneErr, general: undefined }));
                      }
                    }}
                    onBlur={() => {
                      if (!phone.trim()) {
                        setActivePhoneConflict(null);
                        setErrors((prev) => ({ ...prev, phone: undefined, general: undefined }));
                        return;
                      }
                      const phoneErr = validatePhoneInput(phone);
                      if (phoneErr) {
                        setErrors((prev) => ({ ...prev, phone: phoneErr }));
                      }
                      const activeCompanions = seatCount > 1 ? companions.slice(0, seatCount - 1) : [];
                      void runLiveNameCheck(fullName, activeCompanions, phone);
                    }}
                    placeholder="081234567890 (boleh dikosongkan)"
                    aria-invalid={Boolean(errors.phone)}
                    className={`w-full px-3.5 py-2.5 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] transition-colors focus:outline-none focus:ring-2 focus:ring-[#14362A]/20 ${
                      errors.phone
                        ? 'border-[#DC2626] bg-[#FEF2F2]/40'
                        : 'border-[#D6CEBE] focus:border-[#14362A]'
                    }`}
                  />
                  {errors.phone ? (
                    <p
                      role="alert"
                      data-testid="phone-error"
                      className="mt-1.5 text-xs font-medium text-[#991B1B] flex items-start gap-1.5"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{errors.phone}</span>
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-[#78716C]">
                      Opsional — jika diisi, wajib diawali angka 0 (contoh: 081234567890).
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            {/* Card 2 (Middle): Pilih 1 Sesi Ibadah */}
            <fieldset
              data-testid="card-service-selection"
              className="bg-white border border-[#E6DFD3] rounded-xl p-6 flex flex-col gap-5"
            >
              <legend className="sr-only">02. Pilih 1 Sesi Ibadah</legend>
              <div className="pb-3 border-b border-[#ECE7DE] lg:min-h-[4.25rem] flex flex-col justify-end">
                <p className="text-xs font-medium text-[#78716C] mb-1">
                  Langkah 02 · Pilih 1 sesi
                </p>
                <h3 className="font-serif text-lg font-semibold text-[#14362A] leading-snug">
                  Pilih 1 Sesi Ibadah
                </h3>
              </div>

              <div
                className="flex flex-col gap-3.5 flex-1"
                role="radiogroup"
                aria-label="Pilihan Sesi Ibadah Natal"
              >
                {SERVICE_LIST.map((service) => {
                  const quota = quotas[service.id];
                  const { remaining, isFull, isAvailable } = calculateQuotaSummary(quota);
                  const checked = selectedServiceId === service.id;

                  return (
                    <label
                      key={service.id}
                      className={`relative block overflow-hidden rounded-lg border p-4 transition-all ${
                        !isAvailable
                          ? 'cursor-not-allowed bg-[#F5F5F4] border-[#E7E5E4]'
                          : checked
                            ? 'border-[#14362A] bg-[#14362A]/[0.04] ring-1 ring-[#14362A] cursor-pointer'
                            : 'border-[#D6CEBE] bg-white hover:border-[#14362A]/60 cursor-pointer'
                      }`}
                    >
                      <input
                        type="radio"
                        name="serviceId"
                        value={service.id}
                        checked={checked}
                        disabled={!isAvailable}
                        onChange={() => {
                          onServiceChange(service.id);
                          if (errors.serviceId) {
                            setErrors((prev) => ({ ...prev, serviceId: undefined }));
                          }
                        }}
                        className="sr-only"
                      />

                      <div className={!isAvailable ? 'opacity-60 pr-28 sm:pr-32' : ''}>
                        <div className="flex items-start justify-between gap-3 mb-1.5">
                          <div>
                            <span className="block text-xs font-medium text-[#78716C]">
                              {service.code} · {EVENT_INFO.dateDisplay}
                            </span>
                            <span className="block font-serif text-lg font-semibold text-[#1C1917] mt-0.5">
                              {service.id === 'pagi' ? 'Pagi (08.00 WIB)' : 'Sore (17.00 WIB)'}
                            </span>
                          </div>
                          {isAvailable && (
                            <span
                              aria-hidden="true"
                              className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                                checked
                                  ? 'bg-[#14362A] border-[#14362A] text-white'
                                  : 'border-[#A8A29E] bg-white'
                              }`}
                            >
                              {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[#57534E] tabular-nums">
                          {isFull
                            ? `Kuota ${quota.capacity} kursi penuh · Ditutup otomatis`
                            : !quota.isOpen
                              ? 'Pendaftaran ditutup'
                              : `Tersedia ${remaining} dari ${quota.capacity} kursi`}
                        </p>
                      </div>

                      {!isAvailable && (
                        <SessionClosedStamp
                          reason={isFull ? 'full' : 'closed'}
                          size="sm"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-95"
                        />
                      )}
                    </label>
                  );
                })}

                {errors.serviceId && (
                  <p role="alert" className="text-xs font-medium text-[#991B1B] flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.serviceId}</span>
                  </p>
                )}
              </div>

              <div className="pt-4 border-t border-[#ECE7DE] text-xs text-[#57534E] leading-relaxed">
                {selectedServiceInfo ? (
                  <p>
                    Sesi dipilih: <strong className="text-[#14362A]">{selectedServiceInfo.shortLabel}</strong> · {selectedServiceInfo.doorsOpenLabel}.
                  </p>
                ) : (
                  <p>Setiap jemaat hanya diperkenankan memilih satu sesi ibadah (Pagi atau Sore).</p>
                )}
              </div>
            </fieldset>

            {/* Card 3 (Right): Tambah Anggota Rombongan (Opsional, 1-4) */}
            <fieldset
              data-testid="card-seats-companions"
              className="bg-white border border-[#E6DFD3] rounded-xl p-6 flex flex-col gap-5"
            >
              <legend className="sr-only">03. Tambah Anggota Rombongan (Opsional)</legend>
              <div className="pb-3 border-b border-[#ECE7DE] lg:min-h-[4.25rem] flex flex-col justify-end">
                <p className="text-xs font-medium text-[#78716C] mb-1 tabular-nums">
                  Langkah 03 · Opsional (jika bawa pendamping)
                </p>
                <h3 className="font-serif text-lg font-semibold text-[#14362A] leading-snug">
                  Tambah Anggota Rombongan
                </h3>
              </div>

              <div className="space-y-4 flex-1">
                <div>
                  <p className="text-sm font-semibold text-[#1C1917] mb-1">
                    Tambah pendamping (1–4 orang){' '}
                    <span className="font-normal text-xs text-[#78716C]">(Opsional)</span>
                  </p>
                  <p className="text-xs text-[#78716C] mb-3 leading-relaxed">
                    Khusus 1 orang (datang sendiri), lewati langkah ini. Jika ingin menambah orang, pilih jumlah tambahannya (anak usia &gt; 2 tahun terhitung 1 orang).
                  </p>

                  <div
                    role="group"
                    aria-label="Tambah Jumlah Orang (1 sampai 4)"
                    className="grid grid-cols-2 gap-2.5"
                  >
                    {EXTRA_COMPANION_OPTIONS.map((extraCount) => {
                      const targetTotal = extraCount + 1;
                      const active = seatCount === targetTotal;
                      return (
                        <button
                          key={extraCount}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSeatCountChange(active ? 1 : targetTotal)}
                          className={`px-3 py-2.5 rounded-lg border text-center transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14362A] ${
                            active
                              ? 'bg-[#14362A] text-white border-[#14362A]'
                              : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:border-[#14362A]'
                          }`}
                        >
                          <span className="block font-mono text-sm font-semibold tabular-nums">
                            +{extraCount} Orang
                          </span>
                          <span
                            className={`block text-[11px] mt-0.5 tabular-nums ${
                              active ? 'text-[#E7E5E4]' : 'text-[#78716C]'
                            }`}
                          >
                            Total {targetTotal} orang
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {errors.seatCount && (
                    <p role="alert" className="mt-2 text-xs font-medium text-[#991B1B] flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{errors.seatCount}</span>
                    </p>
                  )}
                </div>

                {/* Dynamic Companion Name Inputs */}
                {seatCount === 1 ? (
                  <div className="pt-4 border-t border-[#ECE7DE] text-xs text-[#57534E] leading-relaxed">
                    Saat ini terdaftar <strong className="text-[#1C1917]">1 orang (datang sendiri)</strong>. Tidak perlu mengisi langkah ini bila datang sendiri.
                  </div>
                ) : (
                  <div
                    data-testid="companions-section"
                    className="pt-4 border-t border-[#ECE7DE] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[#14362A]">
                        <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <h4 className="text-xs font-semibold tabular-nums">
                          +{seatCount - 1} Pendamping (Total {seatCount} orang)
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSeatCountChange(1)}
                        className="text-[11px] font-medium text-[#7F1D1D] hover:underline underline-offset-4 cursor-pointer"
                      >
                        Reset (Sendiri)
                      </button>
                    </div>

                    <p className="text-xs text-[#57534E] leading-relaxed">
                      Tuliskan nama lengkap pendamping (tidak perlu menuliskan ulang nama Anda sendiri).
                    </p>

                    <div className="space-y-2.5">
                      {companions.map((compName, idx) => {
                        const compError = errors.companions?.[idx];
                        return (
                          <div key={idx}>
                            <label
                              htmlFor={`companion-name-${idx}`}
                              className="block text-xs font-semibold text-[#44403C] mb-1"
                            >
                              Nama Lengkap Pendamping {idx + 1} <span className="text-[#991B1B]">*</span>
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                id={`companion-name-${idx}`}
                                type="text"
                                required
                                maxLength={120}
                                value={compName}
                                onChange={(e) => handleCompanionChange(idx, e.target.value)}
                                onBlur={() => {
                                  const activeCompanions = seatCount > 1 ? companions.slice(0, seatCount - 1) : [];
                                  void runLiveNameCheck(fullName, activeCompanions, phone);
                                }}
                                placeholder={`Pendamping ke-${idx + 1}`}
                                aria-invalid={Boolean(compError)}
                                className={`flex-1 min-w-0 px-3 py-2 text-sm rounded-lg border bg-white text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:ring-2 focus:ring-[#14362A]/20 ${
                                  compError
                                    ? 'border-[#DC2626] bg-[#FEF2F2]/40'
                                    : 'border-[#D6CEBE] focus:border-[#14362A]'
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() => handleRemoveCompanionRow(idx)}
                                aria-label={`Hapus Pendamping ${idx + 1}`}
                                className="p-2 rounded-lg border border-[#E6DFD3] bg-white text-[#78716C] hover:text-[#991B1B] hover:border-[#FECACA] transition-colors cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                            {compError && (
                              <p
                                role="alert"
                                data-testid={`companion-error-${idx}`}
                                className="mt-1 text-xs font-medium text-[#991B1B] flex items-start gap-1.5"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>{compError}</span>
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {seatCount < EVENT_INFO.maxSeatsPerRegistration && (
                      <button
                        type="button"
                        onClick={handleAddCompanionRow}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14362A] hover:underline underline-offset-4 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Tambah 1 pendamping lagi (maks. 4 pendamping)</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </fieldset>
          </div>

          {/* Inline Duplicate Notice near Submit */}
          {duplicateNotice && !errors.general && (
            <div
              role="alert"
              data-testid="duplicate-submit-notice"
              className="flex items-start gap-3 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <p>{duplicateNotice}</p>
            </div>
          )}

          {duplicateNameNotice && !errors.general && (
            <div
              role="alert"
              data-testid="duplicate-name-notice"
              className="flex items-start gap-3 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold mb-0.5">Nama Sudah Terdaftar di Database</p>
                <p>{duplicateNameNotice}</p>
              </div>
            </div>
          )}

          {duplicatePhoneNotice && !errors.general && (
            <div
              role="alert"
              data-testid="duplicate-phone-notice"
              className="flex items-start gap-3 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold mb-0.5">Nomor Telepon Sudah Terdaftar di Database</p>
                <p>{duplicatePhoneNotice}</p>
              </div>
            </div>
          )}

          {allSessionsClosed && (
            <div
              role="status"
              data-testid="all-sessions-closed-notice"
              className="flex items-start gap-3 p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <p>
                Seluruh sesi Ibadah Natal saat ini telah ditutup karena kuota maksimal telah terpenuhi atau ditutup oleh panitia.
              </p>
            </div>
          )}

          {/* Submit Footer Bar */}
          <div className="bg-white border border-[#E6DFD3] rounded-xl px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#1C1917] tabular-nums">
                Ringkasan:{' '}
                {selectedServiceInfo ? selectedServiceInfo.shortLabel : 'Belum memilih sesi'} ·{' '}
                {seatCount === 1
                  ? '1 orang (datang sendiri)'
                  : `${seatCount} orang (Anda + ${seatCount - 1} pendamping)`}
              </p>
              <p className="text-xs text-[#78716C] leading-relaxed">
                {checkingNames
                  ? 'Memeriksa ketersediaan nama & nomor telepon di database...'
                  : 'Dengan mendaftar, Anda bersedia hadir 15 menit sebelum ibadah dimulai bersama seluruh anggota rombongan.'}
              </p>
            </div>
            <button
              type="submit"
              disabled={
                submitting ||
                Boolean(duplicateNotice) ||
                Boolean(duplicateNameNotice) ||
                Boolean(duplicatePhoneNotice) ||
                allSessionsClosed
              }
              className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-[#7F1D1D] rounded-lg hover:bg-[#661515] transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7F1D1D]"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Memproses Pendaftaran...</span>
                </>
              ) : allSessionsClosed ? (
                <span>Pendaftaran Ditutup</span>
              ) : (
                <span>Daftar Ibadah Natal</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
};
