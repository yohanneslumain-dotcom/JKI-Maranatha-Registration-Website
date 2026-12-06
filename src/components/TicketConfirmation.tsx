import React, { useEffect, useState } from 'react';
import { Check, Copy, Printer, RotateCcw } from 'lucide-react';
import QRCode from 'qrcode';
import { EVENT_INFO, SERVICES } from '../constants/eventConfig';
import {
  buildTicketQrPayload,
  hasRealEmail,
  hasRealPhone,
  RegistrationRecord,
} from '../utils/registrationValidation';

interface TicketConfirmationProps {
  record: RegistrationRecord;
  onRegisterAnother: () => void;
}

export const TicketConfirmation: React.FC<TicketConfirmationProps> = ({
  record,
  onRegisterAnother,
}) => {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const service = SERVICES[record.serviceId];

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(buildTicketQrPayload(record.ticketCode), {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#14362A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [record.ticketCode]);

  const handleCopySummary = async () => {
    const companionLine =
      record.companions.length > 0
        ? `\nAnggota Rombongan: ${record.companions.join(', ')}`
        : '';
    const summary = [
      `Bukti Pendaftaran ${EVENT_INFO.eventTitle}`,
      `Kode Tiket: ${record.ticketCode}`,
      `Nama Pendaftar: ${record.fullName}`,
      `Sesi Ibadah: ${service.shortLabel}`,
      `Tanggal: ${EVENT_INFO.dateDisplay}`,
      `Lokasi: ${EVENT_INFO.venueDisplay}`,
      `Total Kursi: ${record.seatCount} kursi${companionLine}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked in some headless contexts
    }
  };

  return (
    <section
      id="pendaftaran"
      data-testid="ticket-confirmation"
      className="scroll-mt-16 py-16 lg:py-20 border-b border-[#E6DFD3]"
    >
      <div className="max-w-2xl mx-auto px-5 sm:px-8">
        <div className="text-center mb-8">
          <div className="w-12 h-12 rounded-full bg-[#14362A] text-white inline-flex items-center justify-center mb-4">
            <Check className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-2">
            Pendaftaran Berhasil Tercatat
          </p>
          <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#14362A] mb-2">
            Bukti Pendaftaran Ibadah Natal
          </h2>
          <p className="text-sm text-[#57534E] max-w-lg mx-auto">
            Silakan simpan screenshot atau cetak bukti pendaftaran ini untuk ditunjukkan kepada usher di pintu masuk Main Hall.
          </p>
        </div>

        {/* Printable E-Ticket Pass */}
        <div className="bg-white border border-[#D6CEBE] rounded-xl overflow-hidden">
          <div className="bg-[#14362A] text-[#FAF8F4] px-6 sm:px-8 py-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-[#D6D3D1] mb-1">{EVENT_INFO.churchName}</p>
              <h3 className="font-serif text-xl sm:text-2xl font-semibold">
                {service.title}
              </h3>
              <p className="text-xs sm:text-sm text-[#E7E5E4] mt-1">
                {EVENT_INFO.dateDisplay} · Pukul {service.timeLabel}
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-[11px] text-[#D6D3D1] mb-1">Kode Registrasi</p>
              <p
                data-testid="ticket-code"
                className="font-mono text-xl font-semibold tracking-wider text-[#F6DF9E] tabular-nums"
              >
                {record.ticketCode}
              </p>
            </div>
          </div>

          <div className="p-6 sm:p-8">
            {/* Scannable QR Pass Strip */}
            <div className="mb-6 pb-6 border-b border-[#ECE7DE] flex flex-col sm:flex-row items-center gap-5">
              <div className="w-32 h-32 sm:w-36 sm:h-36 shrink-0 rounded-xl border border-[#D6CEBE] bg-white p-2 flex items-center justify-center">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR Code tiket ${record.ticketCode}`}
                    data-testid="ticket-qr-image"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <span className="font-mono text-xs text-[#78716C]">{record.ticketCode}</span>
                )}
              </div>
              <div className="text-center sm:text-left space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#785927]">
                  QR Code Check-In Usher
                </p>
                <p className="text-sm font-semibold text-[#14362A]">
                  Tunjukkan QR Code ini saat tiba di pintu masuk gereja
                </p>
                <p className="text-xs text-[#57534E] leading-relaxed">
                  Panitia akan memindai kode ini untuk mencatat kehadiran Anda dan rombongan secara cepat tanpa antre panjang.
                </p>
              </div>
            </div>

            <dl className="divide-y divide-[#ECE7DE] text-sm">
              <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-[#78716C]">Nama Pendaftar Utama</dt>
                <dd className="font-semibold text-[#1C1917] sm:text-right">{record.fullName}</dd>
              </div>
              <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-[#78716C]">Alamat Email</dt>
                <dd
                  className={`font-medium sm:text-right ${
                    hasRealEmail(record.email) ? 'text-[#1C1917]' : 'text-[#78716C] italic'
                  }`}
                >
                  {hasRealEmail(record.email) ? record.email : 'Tidak diisi (opsional)'}
                </dd>
              </div>
              <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-[#78716C]">Nomor WhatsApp</dt>
                <dd
                  className={`sm:text-right ${
                    hasRealPhone(record.phone)
                      ? 'font-mono text-[#1C1917] tabular-nums'
                      : 'font-medium text-[#78716C] italic'
                  }`}
                >
                  {hasRealPhone(record.phone) ? record.phone : 'Tidak diisi (opsional)'}
                </dd>
              </div>
              <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-[#78716C]">Lokasi Ibadah</dt>
                <dd className="font-medium text-[#1C1917] sm:text-right">
                  {EVENT_INFO.venueDisplay}
                </dd>
              </div>
              <div className="py-3.5 flex flex-col sm:flex-row sm:justify-between gap-1">
                <dt className="text-[#78716C]">Total Kursi Dipesan</dt>
                <dd className="font-semibold text-[#14362A] sm:text-right tabular-nums">
                  {record.seatCount} Kursi ({record.seatCount === 1 ? 'Datang Sendiri' : `Termasuk ${record.companions.length} Pendamping`})
                </dd>
              </div>

              {record.companions.length > 0 && (
                <div className="py-3.5">
                  <dt className="text-[#78716C] mb-2">Daftar Nama Anggota Rombongan</dt>
                  <dd>
                    <ol className="space-y-1.5 text-[#1C1917] font-medium">
                      {record.companions.map((name, idx) => (
                        <li key={idx} className="flex items-baseline gap-2.5">
                          <span className="font-mono text-xs text-[#78716C] tabular-nums">
                            0{idx + 1}.
                          </span>
                          <span>{name}</span>
                        </li>
                      ))}
                    </ol>
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-6 pt-5 border-t border-[#ECE7DE] text-xs text-[#57534E] leading-relaxed">
              <strong className="text-[#1C1917]">Catatan Kehadiran:</strong> Harap hadir paling lambat 15 menit sebelum ibadah dimulai ({service.doorsOpenLabel}).{' '}
              {record.seatCount > 1
                ? 'Seluruh anggota rombongan wajib datang dan masuk bersamaan saat menunjukkan bukti pendaftaran ini kepada usher.'
                : 'Tunjukkan bukti pendaftaran ini kepada usher di pintu masuk.'}
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="no-print mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            <span>Cetak / Simpan PDF</span>
          </button>

          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#1C1917] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] transition-colors cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-[#14362A]" aria-hidden="true" />
                <span>Tersalin ke Clipboard</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                <span>Salin Ringkasan Tiket</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onRegisterAnother}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#57534E] bg-transparent border border-transparent hover:text-[#14362A] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Daftarkan Jemaat Lain</span>
          </button>
        </div>
      </div>
    </section>
  );
};
