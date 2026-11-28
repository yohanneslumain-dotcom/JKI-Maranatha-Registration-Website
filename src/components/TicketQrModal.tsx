import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, X } from 'lucide-react';
import { SERVICES } from '../constants/eventConfig';
import {
  buildTicketQrPayload,
  RegistrationRecord,
} from '../utils/registrationValidation';

interface TicketQrModalProps {
  record: RegistrationRecord;
  onClose: () => void;
}

export const TicketQrModal: React.FC<TicketQrModalProps> = ({ record, onClose }) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(buildTicketQrPayload(record.ticketCode), {
      width: 320,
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

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `qr-${record.ticketCode}.png`;
    link.click();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ticket-qr-modal-title"
      data-testid="ticket-qr-modal"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-sm w-full p-6 text-center space-y-4">
        <div className="flex items-start justify-between gap-2 text-left">
          <div>
            <p className="text-xs font-medium text-[#785927]">QR Tiket Jemaat</p>
            <h2 id="ticket-qr-modal-title" className="font-serif text-xl font-semibold text-[#14362A]">
              {record.fullName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup QR tiket"
            className="p-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mx-auto w-56 h-56 rounded-xl border border-[#D6CEBE] bg-white p-3 flex items-center justify-center">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR Code tiket ${record.ticketCode}`}
              className="w-full h-full object-contain"
            />
          ) : (
            <span className="font-mono text-sm text-[#78716C]">{record.ticketCode}</span>
          )}
        </div>

        <div className="space-y-1">
          <p className="font-mono text-base font-semibold text-[#14362A] tracking-wider">
            {record.ticketCode}
          </p>
          <p className="text-xs text-[#57534E]">
            {SERVICES[record.serviceId].shortLabel} · {record.seatCount} Kursi
          </p>
        </div>

        <button
          type="button"
          disabled={!qrDataUrl}
          onClick={handleDownloadQr}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>Unduh Gambar QR (.png)</span>
        </button>
      </div>
    </div>
  );
};
