import React, { useState } from 'react';
import { ArrowDown, ArrowRight } from 'lucide-react';
import {
  EVENT_INFO,
  REGISTRATION_GUIDELINES,
  SERVICE_LIST,
  ServiceId,
} from '../constants/eventConfig';
import { calculateQuotaSummary, ServiceQuotaState } from '../utils/registrationValidation';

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

  return (
    <section id="top" className="no-print border-b border-[#E6DFD3]">
      {/* Editorial Asymmetric Hero */}
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-10 pb-12 lg:pt-16 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Left Editorial Column */}
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-4">
              {EVENT_INFO.greeting} · Perayaan Natal 2026
            </p>

            <h1
              className="font-serif text-4xl sm:text-5xl lg:text-[3.25rem] font-semibold tracking-tight text-[#14362A] leading-[1.12] mb-6"
              style={{ textWrap: 'balance' }}
            >
              Pendaftaran Ibadah Natal JKI Maranatha
            </h1>

            <p className="text-base sm:text-[1.0625rem] text-[#44403C] leading-relaxed max-w-xl mb-8">
              {EVENT_INFO.invitation}
            </p>

            {/* Unboxed Editorial Event Metadata (Zero Pills) */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-8 py-5 border-y border-[#E6DFD3] mb-8 text-sm">
              <div>
                <dt className="text-xs text-[#78716C] mb-1">Hari & Tanggal</dt>
                <dd className="font-semibold text-[#1C1917]">{EVENT_INFO.dateDisplay}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C] mb-1">Lokasi Ibadah</dt>
                <dd className="font-semibold text-[#1C1917]">{EVENT_INFO.venueDisplay}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C] mb-1">Pilihan Sesi</dt>
                <dd className="font-semibold text-[#1C1917] tabular-nums">
                  Pagi 08.00 WIB · Sore 17.00 WIB
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#78716C] mb-1">Batas Pendaftaran</dt>
                <dd className="font-semibold text-[#1C1917]">{EVENT_INFO.deadlineDisplay}</dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-6">
              <button
                type="button"
                onClick={onJumpToRegister}
                className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-[#7F1D1D] rounded-lg hover:bg-[#661515] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7F1D1D]"
              >
                <span>Isi Formulir Pendaftaran</span>
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>
              <a
                href="#ketentuan"
                className="text-sm font-medium text-[#14362A] hover:underline underline-offset-4 whitespace-nowrap"
              >
                Baca ketentuan pendaftaran
              </a>
            </div>
          </div>

          {/* Right Sanctuary Visual Column */}
          <div className="lg:col-span-6">
            <figure className="h-full flex flex-col">
              <div className="relative flex-1 min-h-[260px] sm:min-h-[340px] lg:min-h-0 rounded-xl overflow-hidden bg-[#14362A] border border-[#E6DFD3]">
                {!heroImgError ? (
                  <img
                    src={EVENT_INFO.heroImageUrl}
                    alt={EVENT_INFO.heroImageAlt}
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#14362A] to-[#1F4A3B] text-[#FAF8F4]">
                    <p className="font-serif text-2xl mb-2">{EVENT_INFO.venueDisplay}</p>
                    <p className="text-sm text-[#D6D3D1]">{EVENT_INFO.dateDisplay}</p>
                  </div>
                )}
              </div>
              <figcaption className="mt-2.5 text-xs text-[#78716C] flex items-center justify-between gap-4">
                <span>{EVENT_INFO.venueDisplay}</span>
                <span className="tabular-nums">Kuota 400 kursi per sesi · Maks. 5 kursi / email</span>
              </figcaption>
            </figure>
          </div>
        </div>

        {/* Terms & Conditions directly inside Hero Section */}
        <div
          id="ketentuan"
          data-testid="hero-terms-conditions"
          className="scroll-mt-20 mt-12 pt-10 border-t border-[#E6DFD3]"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-7">
            <div>
              <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-1.5">
                Ketentuan Pendaftaran · Terms & Conditions
              </p>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#14362A]">
                Ketentuan Pendaftaran Ibadah Natal
              </h2>
            </div>
            <p className="text-sm text-[#57534E] max-w-md">
              Mohon perhatikan ketentuan berikut sebelum memilih sesi dan mengisi formulir pendaftaran.
            </p>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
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
        </div>
      </div>

      {/* Full-Width Schedule & Live Seat Quota Strip */}
      <div id="jadwal" className="scroll-mt-16 bg-[#F3EFE8]/70 border-t border-[#E6DFD3]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-12 lg:py-14">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-2">
                Jadwal & Kuota Langsung
              </p>
              <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#14362A]">
                Pilih 1 dari 2 Sesi Ibadah Natal
              </h2>
            </div>
            <p className="text-sm text-[#57534E] max-w-md">
              Setiap pendaftar hanya dapat memilih satu sesi. Kuota diperbarui otomatis dan ditutup saat mencapai 400 kursi.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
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
                  <div className="aspect-[16/9] w-full overflow-hidden bg-[#14362A]">
                    {!serviceImgErrors[service.id] ? (
                      <img
                        src={service.imageUrl}
                        alt={service.imageAlt}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setServiceImgErrors((prev) => ({ ...prev, [service.id]: true }))
                        }
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-[#14362A] text-[#FAF8F4] font-serif text-xl">
                        {service.title}
                      </div>
                    )}
                  </div>

                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-baseline justify-between gap-4 mb-2">
                        <p className="text-xs font-medium text-[#78716C]">
                          {service.code} · {service.doorsOpenLabel}
                        </p>
                        <span
                          className={`text-xs font-semibold tabular-nums ${
                            !isAvailable ? 'text-[#991B1B]' : 'text-[#14362A]'
                          }`}
                        >
                          {!quota.isOpen
                            ? 'Pendaftaran Ditutup'
                            : isFull
                              ? 'Kuota Penuh'
                              : `${remaining} kursi tersisa`}
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-3 mb-2">
                        <h3 className="font-serif text-lg sm:text-xl font-semibold text-[#1C1917] leading-snug">
                          {service.title}
                        </h3>
                        <span className="font-mono text-sm sm:text-base font-semibold text-[#14362A] tabular-nums whitespace-nowrap shrink-0">
                          {service.timeLabel}
                        </span>
                      </div>

                      <p className="text-sm text-[#57534E] leading-relaxed mb-5">
                        {service.description}
                      </p>
                    </div>

                    <div>
                      {/* Hairline Quota Bar */}
                      <div className="mb-4">
                        <div className="flex items-center justify-between text-xs text-[#57534E] mb-1.5 tabular-nums">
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
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-[#14362A] text-white border-[#14362A]'
                            : 'bg-white text-[#14362A] border-[#D6CEBE] hover:border-[#14362A] hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <span>
                          {!isAvailable
                            ? !quota.isOpen
                              ? 'Sesi Ditutup'
                              : 'Kuota Sesi Penuh'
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
