import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { SERVICES } from '../constants/eventConfig';
import { toggleRegistrationCheckIn } from '../services/registrationService';
import {
  findRegistrationByTicketCode,
  parseScannedTicketCode,
  RegistrationRecord,
} from '../utils/registrationValidation';

export interface QrSheetSyncFeedback {
  status: 'synced' | 'no_token' | 'error';
  tabTitle?: string;
  message?: string;
}

interface QrCheckInModalProps {
  records: RegistrationRecord[];
  onSyncCheckInRecord?: (record: RegistrationRecord) => Promise<QrSheetSyncFeedback>;
  onClose: () => void;
}

type ScanResult =
  | {
      status: 'checked_in_now';
      record: RegistrationRecord;
      scannedCode: string;
      sheetSync?: QrSheetSyncFeedback;
    }
  | {
      status: 'already_checked_in';
      record: RegistrationRecord;
      scannedCode: string;
    }
  | {
      status: 'not_found';
      scannedCode: string;
    }
  | {
      status: 'error';
      scannedCode: string;
      message: string;
    };

export const QrCheckInModal: React.FC<QrCheckInModalProps> = ({
  records,
  onSyncCheckInRecord,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const processingRef = useRef(false);
  const lastHandledRef = useRef<{ code: string; at: number } | null>(null);
  const recordsRef = useRef<RegistrationRecord[]>(records);
  const onSyncCheckInRecordRef = useRef(onSyncCheckInRecord);

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unavailable'>('starting');
  const [cameraError, setCameraError] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [manualCode, setManualCode] = useState('');
  const [processing, setProcessing] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  useEffect(() => {
    onSyncCheckInRecordRef.current = onSyncCheckInRecord;
  }, [onSyncCheckInRecord]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleDetectedCode = useCallback(async (rawText: string, isManual = false) => {
    const parsedCode = parseScannedTicketCode(rawText);
    if (!parsedCode) {
      if (isManual) {
        setScanResult({
          status: 'error',
          scannedCode: rawText.trim() || '-',
          message: 'Format kode tiket tidak valid. Masukkan kode seperti MRN-ABC234.',
        });
      }
      return;
    }

    const now = Date.now();
    if (
      !isManual &&
      lastHandledRef.current &&
      lastHandledRef.current.code === parsedCode &&
      now - lastHandledRef.current.at < 2500
    ) {
      return;
    }

    if (processingRef.current) return;
    processingRef.current = true;
    lastHandledRef.current = { code: parsedCode, at: now };
    setProcessing(true);

    try {
      const match = findRegistrationByTicketCode(recordsRef.current, parsedCode);
      if (!match) {
        setScanResult({
          status: 'not_found',
          scannedCode: parsedCode,
        });
        return;
      }

      if (match.checkedIn) {
        setScanResult({
          status: 'already_checked_in',
          record: match,
          scannedCode: parsedCode,
        });
        return;
      }

      await toggleRegistrationCheckIn(match.emailHash, true);
      const updatedRecord: RegistrationRecord = { ...match, checkedIn: true };
      const sheetSync = onSyncCheckInRecordRef.current
        ? await onSyncCheckInRecordRef.current(updatedRecord)
        : undefined;
      setScanResult({
        status: 'checked_in_now',
        record: updatedRecord,
        scannedCode: parsedCode,
        sheetSync,
      });
      if (isManual) {
        setManualCode('');
      }
    } catch (err) {
      setScanResult({
        status: 'error',
        scannedCode: parsedCode,
        message:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan status check-in ke database. Silakan coba lagi.',
      });
    } finally {
      processingRef.current = false;
      setProcessing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const scanLoop = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (
        video &&
        canvas &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        !processingRef.current
      ) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'attemptBoth',
          });
          if (decoded?.data) {
            void handleDetectedCode(decoded.data, false);
          }
        }
      }

      rafRef.current = requestAnimationFrame(scanLoop);
    };

    const startCamera = async () => {
      stopCamera();
      setCameraState('starting');
      setCameraError('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('unavailable');
        setCameraError(
          'Browser atau perangkat ini tidak mendukung akses kamera langsung. Gunakan input kode tiket manual di bawah.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('active');
        rafRef.current = requestAnimationFrame(scanLoop);
      } catch (err) {
        if (cancelled) return;
        const errName = err instanceof DOMException ? err.name : '';
        setCameraState('unavailable');
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            'Izin kamera ditolak oleh browser. Aktifkan izin kamera pada browser Anda atau masukkan kode tiket secara manual.'
          );
        } else {
          setCameraError(
            'Kamera tidak ditemukan atau sedang dipakai aplikasi lain. Anda tetap dapat check-in menggunakan input kode tiket di bawah.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, handleDetectedCode, stopCamera]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleDetectedCode(manualCode, true);
  };

  const handleResetScan = () => {
    setScanResult(null);
    lastHandledRef.current = null;
  };

  const checkedInSeats = records.reduce(
    (sum, rec) => (rec.checkedIn ? sum + rec.seatCount : sum),
    0
  );
  const totalSeats = records.reduce((sum, rec) => sum + rec.seatCount, 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-modal-title"
      data-testid="qr-checkin-modal"
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-lg w-full overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="bg-[#14362A] text-[#FAF8F4] px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-[#F6DF9E] shrink-0" aria-hidden="true" />
            <div>
              <h2 id="qr-scanner-modal-title" className="font-serif text-lg font-semibold leading-tight">
                Scan QR Check-In Jemaat
              </h2>
              <p className="text-xs text-[#D6D3D1] tabular-nums">
                Tercatat hadir: {checkedInSeats} / {totalSeats} kursi
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup scanner QR"
            className="p-1.5 rounded-lg text-[#D6D3D1] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Camera Viewport */}
          <div className="relative rounded-xl overflow-hidden bg-[#1C1917] aspect-[4/3] flex items-center justify-center border border-[#D6CEBE]">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${cameraState === 'active' ? 'block' : 'hidden'}`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {cameraState === 'active' && (
              <>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-48 h-48 sm:w-52 sm:h-52 border-2 border-[#F6DF9E] rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                </div>
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/65 text-white text-[11px] font-medium flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-[#F6DF9E]" aria-hidden="true" />
                  <span>Arahkan ke QR tiket jemaat</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                  }
                  className="absolute bottom-3 right-3 px-3 py-1.5 rounded-lg bg-black/70 hover:bg-black/85 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ganti Kamera</span>
                </button>
              </>
            )}

            {cameraState === 'starting' && (
              <div className="text-center text-[#FAF8F4] px-6 space-y-2">
                <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#F6DF9E]" aria-hidden="true" />
                <p className="text-xs text-[#D6D3D1]">Mengaktifkan kamera untuk scan QR...</p>
              </div>
            )}

            {cameraState === 'unavailable' && (
              <div className="text-center text-[#FAF8F4] px-6 space-y-2.5">
                <CameraOff className="w-8 h-8 mx-auto text-[#F6DF9E]" aria-hidden="true" />
                <p className="text-sm font-medium">Kamera Tidak Aktif</p>
                <p className="text-xs text-[#D6D3D1] leading-relaxed max-w-sm mx-auto">
                  {cameraError}
                </p>
              </div>
            )}
          </div>

          {/* Scan Result Feedback Card */}
          {scanResult && (
            <div
              role="status"
              data-testid="qr-scan-result"
              className={`rounded-xl border p-4 space-y-3 ${
                scanResult.status === 'checked_in_now'
                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                  : scanResult.status === 'already_checked_in'
                    ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {scanResult.status === 'checked_in_now' ? (
                    <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#15803D]" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div>
                    <p className="text-sm font-semibold">
                      {scanResult.status === 'checked_in_now'
                        ? 'Check-In Berhasil Dicatat'
                        : scanResult.status === 'already_checked_in'
                          ? 'Tiket Sudah Check-In Sebelumnya'
                          : scanResult.status === 'not_found'
                            ? 'Kode Tiket Tidak Ditemukan'
                            : 'Gagal Memproses Tiket'}
                    </p>
                    <p className="font-mono text-xs mt-0.5 opacity-90">
                      Kode: {scanResult.scannedCode}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleResetScan}
                  className="text-xs font-semibold underline underline-offset-4 cursor-pointer shrink-0"
                >
                  Scan Berikutnya
                </button>
              </div>

              {(scanResult.status === 'checked_in_now' ||
                scanResult.status === 'already_checked_in') && (
                <div className="bg-white/80 rounded-lg p-3 border border-black/5 text-xs text-[#1C1917] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{scanResult.record.fullName}</span>
                    <span className="font-mono font-semibold text-[#14362A] tabular-nums">
                      {scanResult.record.seatCount} Kursi
                    </span>
                  </div>
                  <p className="text-[#57534E]">
                    {SERVICES[scanResult.record.serviceId].shortLabel} · {scanResult.record.phone}
                  </p>
                  {scanResult.record.companions.length > 0 && (
                    <p className="text-[#44403C] flex items-start gap-1.5 pt-1 border-t border-[#ECE7DE]">
                      <Users className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#78716C]" aria-hidden="true" />
                      <span>Pendamping: {scanResult.record.companions.join(', ')}</span>
                    </p>
                  )}
                  {scanResult.status === 'checked_in_now' && scanResult.sheetSync && (
                    <p
                      className={`pt-1 border-t border-[#ECE7DE] text-[11px] font-medium ${
                        scanResult.sheetSync.status === 'synced'
                          ? 'text-[#15803D]'
                          : scanResult.sheetSync.status === 'error'
                            ? 'text-[#991B1B]'
                            : 'text-[#78716C]'
                      }`}
                    >
                      {scanResult.sheetSync.status === 'synced'
                        ? `Tercatat juga ke Google Sheet tab "${scanResult.sheetSync.tabTitle || (scanResult.record.serviceId === 'pagi' ? 'Check-In Pagi' : 'Check-In Sore')}".`
                        : scanResult.sheetSync.status === 'error'
                          ? `Catatan Sheet: ${scanResult.sheetSync.message || 'Gagal menyinkronkan ke Sheet.'}`
                          : 'Sheet belum terhubung — dapat disinkronkan dari Portal Panitia.'}
                    </p>
                  )}
                </div>
              )}

              {scanResult.status === 'not_found' && (
                <p className="text-xs leading-relaxed">
                  Pastikan QR berasal dari bukti pendaftaran Ibadah Natal JKI Maranatha atau periksa kembali kode registrasi jemaat.
                </p>
              )}

              {scanResult.status === 'error' && (
                <p className="text-xs leading-relaxed">{scanResult.message}</p>
              )}
            </div>
          )}

          {/* Manual / USB Barcode Scanner Input */}
          <form onSubmit={handleManualSubmit} className="pt-1 border-t border-[#ECE7DE] space-y-2">
            <label
              htmlFor="manual-ticket-code"
              className="block text-xs font-semibold text-[#1C1917]"
            >
              Atau Ketik / Tempel Kode Tiket (Scanner USB / Manual)
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="manual-ticket-code"
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Contoh: MRN-ABC234"
                  className="w-full pl-9 pr-3 py-2.5 text-sm font-mono uppercase rounded-lg border border-[#D6CEBE] bg-white text-[#1C1917] placeholder:normal-case placeholder:font-sans placeholder:text-[#A8A29E] focus:outline-none focus:border-[#14362A]"
                />
              </div>
              <button
                type="submit"
                disabled={processing || !manualCode.trim()}
                className="px-4 py-2.5 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {processing ? 'Memproses...' : 'Check-In'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
