import React, { useState } from 'react';
import { ArrowDown, ArrowRight, ChevronDown } from 'lucide-react';
import {
  EVENT_INFO,
  REGISTRATION_GUIDELINES,
  SERVICE_LIST,
  ServiceId,
} from '../constants/eventConfig';
import { calculateQuotaSummary, ServiceQuotaState } from '../utils/registrationValidation';
import { SessionClosedStamp } from './SessionClosedStamp';

interface HeroSectionProps {
  quotas: Record<ServiceId, ServiceQuotaState>;
  selectedServiceId: ServiceId | '';
  onSelectServiceAndScroll: (serviceId: ServiceId) => void;
  onJumpToRegister: () => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  quotas,
  selectedServiceId,
  onSelectServiceAndScroll,
  onJumpToRegister,
}) => {
  const [heroImgError, setHeroImgError] = useState(false);
  const [serviceImgErrors, setServiceImgErrors] = useState<Record<string, boolean>>({});
  const [expandedRule, setExpandedRule] = useState<string | null>('01');

  return (
    <section id="top" className="no-print border-b border-[#E6DFD3]">
      {/* Page 1 (Mobile) / Editorial Asymmetric Hero */}
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <div className="min-h-[calc(100svh-65px)] lg:min-h-0 flex flex-col justify-between lg:block pt-4 pb-5 sm:pt-8 sm:pb-10 lg:pt-16 lg:pb-16">
          <div className="flex-1 flex flex-col justify-center lg:block">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 lg:gap-12 items-stretch">
              {/* Left Editorial Column */}
              <div className="order-2 lg:order-1 lg:col-span-6 flex flex-col justify-center">
                <p className="text-[11px] sm:text-xs font-medium tracking-[0.14em] text-[#785927] mb-1.5 sm:mb-4">
                  {EVENT_INFO.greeting} · Perayaan Natal 2026
                </p>

                <h1
                  className="font-serif text-[1.75rem] sm:text-5xl lg:text-[3.25rem] font-semibold tracking-tight text-[#14362A] leading-[1.12] mb-3.5 sm:mb-6"
                  style={{ textWrap: 'balance' }}
                >
                  Pendaftaran Ibadah Natal JKI Maranatha
                </h1>

                <p className="hidden sm:block text-base sm:text-[1.0625rem] text-[#44403C] leading-relaxed max-w-xl mb-8">
                  {EVENT_INFO.invitation}
                </p>

                {/* Unboxed Editorial Event Metadata (Zero Pills) */}
                <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4 sm:gap-y-4 sm:gap-x-8 py-3 sm:py-5 border-y border-[#E6DFD3] mb-4 sm:mb-8 text-xs sm:text-sm">
                  <div>
                    <dt className="text-[11px] sm:text-xs text-[#78716C] mb-0.5 sm:mb-1">Hari & Tanggal</dt>
                    <dd className="font-semibold text-[#1C1917] leading-snug">{EVENT_INFO.dateDisplay}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] sm:text-xs text-[#78716C] mb-0.5 sm:mb-1">Lokasi Ibadah</dt>
                    <dd className="font-semibold text-[#1C1917] leading-snug">{EVENT_INFO.venueDisplay}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] sm:text-xs text-[#78716C] mb-0.5 sm:mb-1">Pilihan Sesi</dt>
                    <dd className="font-semibold text-[#1C1917] tabular-nums leading-snug">
                      Pagi 08.00 WIB · Sore 17.00 WIB
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] sm:text-xs text-[#78716C] mb-0.5 sm:mb-1">Batas Pendaftaran</dt>
                    <dd className="font-semibold text-[#1C1917] leading-snug">{EVENT_INFO.deadlineDisplay}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                  <button
                    type="button"
                    onClick={onJumpToRegister}
                    className="inline-flex items-center gap-2.5 px-5 py-2.5 sm:px-6 sm:py-3 text-sm font-semibold text-white bg-[#7F1D1D] rounded-lg hover:bg-[#661515] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7F1D1D]"
                  >
                    <span>Isi Formulir Pendaftaran</span>
                    <ArrowDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <a
                    href="#ketentuan"
                    className="hidden lg:inline text-sm font-medium text-[#14362A] hover:underline underline-offset-4 whitespace-nowrap"
                  >
                    Baca ketentuan pendaftaran
                  </a>
                </div>
              </div>

              {/* Right Sanctuary Visual Column */}
              <div className="order-1 lg:order-2 lg:col-span-6">
                <figure className="h-full flex flex-col">
                  <div className="relative flex-1 aspect-[16/10] sm:aspect-[4/3] lg:aspect-auto lg:min-h-0 rounded-xl overflow-hidden bg-[#14362A] border border-[#E6DFD3]">
                    {!heroImgError ? (
                      <img
                        src={EVENT_INFO.heroImageUrl}
                        alt={EVENT_INFO.heroImageAlt}
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImgError(true)}
                        className="w-full h-full object-cover object-[50%_44%] lg:object-center"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#14362A] to-[#1F4A3B] text-[#FAF8F4]">
                        <p className="font-serif text-2xl mb-2">{EVENT_INFO.venueDisplay}</p>
                        <p className="text-sm text-[#D6D3D1]">{EVENT_INFO.dateDisplay}</p>
                      </div>
                    )}
                  </div>
                  <figcaption className="hidden sm:flex mt-2.5 text-xs text-[#78716C] items-center justify-between gap-4">
                    <span>{EVENT_INFO.venueDisplay}</span>
                    <span className="tabular-nums">Kuota 400 kursi per sesi · Maks. 5 kursi / pendaftaran</span>
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>

          {/* Mobile First-Page Scroll Cue */}
          <div className="lg:hidden pt-3 flex items-center justify-between border-t border-[#E6DFD3]/70 text-xs text-[#78716C]">
            <a
              href="#ketentuan"
              className="inline-flex items-center gap-1.5 font-medium text-[#14362A] hover:underline underline-offset-4"
            >
              <span>Ketentuan & Jadwal</span>
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
            <a
              href="#jadwal"
              className="font-medium text-[#785927] hover:underline underline-offset-4"
            >
              Lihat Kuota Sesi
            </a>
          </div>
        </div>

        {/* Page 2 (Mobile) / Terms & Conditions */}
        <div
          id="ketentuan"
          data-testid="hero-terms-conditions"
          className="scroll-mt-16 py-9 lg:py-0 lg:pb-16 lg:pt-10 border-t border-[#E6DFD3]"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-2 md:gap-3 mb-5 md:mb-7">
            <div>
              <p className="text-[11px] sm:text-xs font-medium tracking-[0.14em] text-[#785927] mb-1">
                Ketentuan Pendaftaran · Terms & Conditions
              </p>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#14362A]">
                Ketentuan Pendaftaran Ibadah Natal
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#57534E] max-w-md">
              Mohon perhatikan ketentuan berikut sebelum memilih sesi dan mengisi formulir pendaftaran.
            </p>
          </div>

          {/* Mobile: Compact Expandable Rules (Fits cleanly on 1 screen) */}
          <ol className="md:hidden divide-y divide-[#E6DFD3] border-y border-[#E6DFD3]">
            {REGISTRATION_GUIDELINES.map((item) => {
              const isOpen = expandedRule === item.index;
              return (
                <li key={item.index}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedRule(isOpen ? null : item.index)}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <span className="flex items-baseline gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-semibold text-[#785927] tabular-nums shrink-0">
                        {item.index}.
                      </span>
                      <span className="text-sm font-semibold text-[#1C1917] truncate">
                        {item.title}
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#78716C] shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-[#14362A]' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <p className="pb-3 pl-7 text-xs text-[#57534E] leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          {/* Desktop / Tablet: Full 3-Column Open Grid */}
          <ol className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
            {REGISTRATION_GUIDELINES.map((item) => (
              <li
                key={item.index}
                className="pt-4 border-t border-[#E6DFD3]/80 flex items-baseline gap-3.5"
              >
                <span className="font-mono text-xs font-semibold text-[#785927] tabular-nums shrink-0">
                  {item.index}.
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#1C1917] mb-1">{item.title}</h3>
                  <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className="md:hidden mt-5 flex items-center justify-between text-xs">
            <a
              href="#jadwal"
              className="inline-flex items-center gap-1.5 font-semibold text-[#14362A] hover:underline underline-offset-4"
            >
              <span>Lanjut ke Jadwal & Kuota</span>
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      {/* Page 3 (Mobile) / Full-Width Schedule & Live Seat Quota Strip */}
      <div
        id="jadwal"
        className="scroll-mt-16 bg-[#F3EFE8]/70 border-t border-[#E6DFD3]"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 sm:py-12 lg:py-14 w-full">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-2 md:gap-4 mb-5 md:mb-8">
            <div>
              <p className="text-[11px] sm:text-xs font-medium tracking-[0.14em] text-[#785927] mb-1 sm:mb-2">
                Jadwal & Kuota Langsung
              </p>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#14362A]">
                Pilih 1 dari 2 Sesi Ibadah Natal
              </h2>
            </div>
            <p className="hidden sm:block text-sm text-[#57534E] max-w-md">
              Setiap pendaftar hanya dapat memilih satu sesi. Kuota diperbarui otomatis dan ditutup saat mencapai 400 kursi.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
            {SERVICE_LIST.map((service) => {
              const quota = quotas[service.id];
              const { remaining, percentUsed, isFull, isAvailable } = calculateQuotaSummary(quota);
              const isSelected = selectedServiceId === service.id;

              return (
                <article
                  key={service.id}
                  data-testid={`session-overview-${service.id}`}
                  className={`bg-white rounded-xl border transition-colors overflow-hidden flex flex-col ${
                    isSelected ? 'border-[#14362A] ring-1 ring-[#14362A]' : 'border-[#E6DFD3]'
                  }`}
                >
                  <div className="relative h-24 sm:h-auto sm:aspect-[16/9] w-full overflow-hidden bg-[#14362A]">
                    {!serviceImgErrors[service.id] ? (
                      <img
                        src={service.imageUrl}
                        alt={service.imageAlt}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setServiceImgErrors((prev) => ({ ...prev, [service.id]: true }))
                        }
                        className={`w-full h-full object-cover transition-all duration-300 ${
                          !isAvailable ? 'grayscale contrast-105 opacity-75' : ''
                        }`}
                      />
                    ) : (
                      <div
                        className={`w-full h-full flex items-center justify-center bg-[#14362A] text-[#FAF8F4] font-serif text-xl ${
                          !isAvailable ? 'grayscale opacity-75' : ''
                        }`}
                      >
                        {service.title}
                      </div>
                    )}

                    {!isAvailable && (
                      <div className="absolute inset-0 bg-black/20 flex items-center justify-center p-2 pointer-events-none">
                        <SessionClosedStamp reason={isFull ? 'full' : 'closed'} />
                      </div>
                    )}
                  </div>

                  <div className="p-4 sm:p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-baseline justify-between gap-4 mb-1 sm:mb-2">
                        <p className="text-[11px] sm:text-xs font-medium text-[#78716C]">
                          {service.code} · {service.doorsOpenLabel}
                        </p>
                        <span
                          className={`text-xs font-semibold tabular-nums ${
                            !isAvailable ? 'text-[#991B1B]' : 'text-[#14362A]'
                          }`}
                        >
                          {!quota.isOpen
                            ? isFull
                              ? 'Kuota Penuh · Sesi Ditutup'
                              : 'Pendaftaran Ditutup'
                            : isFull
                              ? 'Kuota Penuh · Sesi Ditutup'
                              : `${remaining} kursi tersisa`}
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-3 mb-2 sm:mb-2">
                        <h3 className="font-serif text-base sm:text-xl font-semibold text-[#1C1917] leading-snug">
                          {service.title}
                        </h3>
                        <span className="font-mono text-xs sm:text-base font-semibold text-[#14362A] tabular-nums whitespace-nowrap shrink-0">
                          {service.timeLabel}
                        </span>
                      </div>

                      <p className="hidden sm:block text-sm text-[#57534E] leading-relaxed mb-5">
                        {service.description}
                      </p>
                    </div>

                    <div>
                      {/* Hairline Quota Bar */}
                      <div className="mb-3 sm:mb-4">
                        <div className="flex items-center justify-between text-[11px] sm:text-xs text-[#57534E] mb-1 sm:mb-1.5 tabular-nums">
                          <span>Terisi {quota.bookedSeats} dari {quota.capacity} kursi</span>
                          <span>{percentUsed}%</span>
                        </div>
                        <div className="h-1.5 w-full bg-[#ECE7DE] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              !isAvailable ? 'bg-[#991B1B]' : 'bg-[#14362A]'
                            }`}
                            style={{ width: `${percentUsed}%` }}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!isAvailable}
                        onClick={() => onSelectServiceAndScroll(service.id)}
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-[#14362A] text-white border-[#14362A]'
                            : 'bg-white text-[#14362A] border-[#D6CEBE] hover:border-[#14362A] hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <span>
                          {!isAvailable
                            ? isFull
                              ? 'Sesi Ditutup (Kuota Penuh)'
                              : 'Sesi Ditutup'
                            : isSelected
                              ? `Terpilih: ${service.code} (${service.timeLabel})`
                              : `Pilih ${service.code} (${service.timeLabel})`}
                        </span>
                        {isAvailable && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
