import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { CHURCH_WORKSPACE_EMAILS, SERVICES } from '../constants/eventConfig';
import { GmailAuthError, sendQrTicketEmail } from '../services/gmailService';
import { hasRealEmail, RegistrationRecord } from '../utils/registrationValidation';

interface EmailQrModalProps {
  targets: RegistrationRecord[];
  accessToken: string | null;
  senderEmail: string | null;
  onConnectGoogle: () => Promise<string | null>;
  onTokenInvalidated: () => void;
  onSentRecord: (emailHash: string) => void;
  onClose: () => void;
}

interface FailedItem {
  record: RegistrationRecord;
  reason: string;
}

export const EmailQrModal: React.FC<EmailQrModalProps> = ({
  targets,
  accessToken,
  senderEmail,
  onConnectGoogle,
  onTokenInvalidated,
  onSentRecord,
  onClose,
}) => {
  const eligibleTargets = targets.filter((rec) => hasRealEmail(rec.email));
  const skippedNoEmailCount = targets.length - eligibleTargets.length;

  const [phase, setPhase] = useState<'confirm' | 'sending' | 'done'>('confirm');
  const [activeToken, setActiveToken] = useState<string | null>(accessToken);
  const [connecting, setConnecting] = useState(false);
  const [progressIndex, setProgressIndex] = useState(0);
  const [currentRecipient, setCurrentRecipient] = useState<string>('');
  const [sentCount, setSentCount] = useState(0);
  const [failedItems, setFailedItems] = useState<FailedItem[]>([]);
  const [batchQueue, setBatchQueue] = useState<RegistrationRecord[]>(eligibleTargets);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const cancelRequestedRef = useRef(false);

  useEffect(() => {
    setActiveToken(accessToken);
  }, [accessToken]);

  const handleConnectOrSwitch = async () => {
    setAuthNotice(null);
    setConnecting(true);
    try {
      const nextToken = await onConnectGoogle();
      if (nextToken) {
        setActiveToken(nextToken);
      } else {
        setAuthNotice(
          'Izin akses Gmail tidak didapatkan. Pastikan Anda mencentang izin kirim email saat masuk dengan Google.'
        );
      }
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Gagal menghubungkan akun Google.');
    } finally {
      setConnecting(false);
    }
  };

  const runSendBatch = async (queue: RegistrationRecord[]) => {
    let tokenToUse = activeToken;
    if (!tokenToUse) {
      setAuthNotice(
        `Silakan masuk dengan Google (${CHURCH_WORKSPACE_EMAILS.join(' atau ')}) terlebih dahulu.`
      );
      return;
    }

    cancelRequestedRef.current = false;
    setBatchQueue(queue);
    setPhase('sending');
    setProgressIndex(0);
    setSentCount(0);
    setFailedItems([]);
    setAuthNotice(null);

    let localSent = 0;
    const localFailed: FailedItem[] = [];

    for (let i = 0; i < queue.length; i += 1) {
      if (cancelRequestedRef.current) {
        for (let rem = i; rem < queue.length; rem += 1) {
          localFailed.push({
            record: queue[rem],
            reason: 'Pengiriman dihentikan oleh panitia sebelum email ini diproses.',
          });
        }
        break;
      }

      const rec = queue[i];
      setProgressIndex(i + 1);
      setCurrentRecipient(`${rec.fullName} (${rec.email})`);

      try {
        await sendQrTicketEmail(tokenToUse, rec, senderEmail);
        localSent += 1;
        setSentCount(localSent);
        onSentRecord(rec.emailHash);
      } catch (err) {
        if (err instanceof GmailAuthError) {
          onTokenInvalidated();
          setActiveToken(null);
          setAuthNotice(err.message);
          for (let rem = i; rem < queue.length; rem += 1) {
            localFailed.push({
              record: queue[rem],
              reason: 'Izin Gmail berakhir atau belum diberikan.',
            });
          }
          break;
        }
        localFailed.push({
          record: rec,
          reason: err instanceof Error ? err.message : 'Gagal mengirim email.',
        });
      }

      // Polite pause between Gmail API sends to respect per-second rate limits
      if (i < queue.length - 1 && !cancelRequestedRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    setFailedItems(localFailed);
    setPhase('done');
  };

  const isSingle = eligibleTargets.length === 1;
  const churchEmailsLabel = CHURCH_WORKSPACE_EMAILS.join(' / ');
  const isChurchWorkspaceEmail =
    Boolean(senderEmail) &&
    CHURCH_WORKSPACE_EMAILS.some(
      (allowed) => allowed.toLowerCase() === senderEmail?.trim().toLowerCase()
    );
  const showNonChurchSenderHint = Boolean(senderEmail) && !isChurchWorkspaceEmail;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-qr-modal-title"
      data-testid="email-qr-modal"
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-lg w-full overflow-hidden my-auto">
        {/* Header */}
        <div className="bg-[#14362A] text-[#FAF8F4] px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-[#F6DF9E] shrink-0" aria-hidden="true" />
            <div>
              <h2 id="email-qr-modal-title" className="font-serif text-lg font-semibold leading-tight">
                {isSingle
                  ? 'Kirim E-Tiket QR via Gmail'
                  : `Kirim E-Tiket QR ke ${eligibleTargets.length} Email`}
              </h2>
              <p className="text-xs text-[#D6D3D1]">
                {senderEmail ? `Pengirim: ${senderEmail}` : 'Pilih akun Gmail gereja untuk mengirim'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={phase === 'sending'}
            onClick={onClose}
            aria-label="Tutup dialog kirim email QR"
            className="p-1.5 rounded-lg text-[#D6D3D1] hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Google account status / switcher */}
          <div className="bg-[#FAF8F4] border border-[#E6DFD3] rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs space-y-0.5">
              <p className="font-semibold text-[#1C1917]">
                {activeToken
                  ? `Akun Pengirim Aktif: ${senderEmail || 'Akun Google Terhubung'}`
                  : 'Belum terhubung ke Gmail pengirim'}
              </p>
              <p className="text-[#57534E]">
                {activeToken
                  ? 'Email e-tiket QR akan terkirim langsung dari alamat Gmail ini.'
                  : `Masuk dengan ${churchEmailsLabel} agar email terkirim dari akun gereja.`}
              </p>
            </div>

            <button
              type="button"
              disabled={connecting || phase === 'sending'}
              onClick={handleConnectOrSwitch}
              className="px-3.5 py-2 text-xs font-semibold text-[#14362A] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {connecting
                ? 'Menghubungkan...'
                : activeToken
                  ? 'Ganti Akun Google'
                  : 'Masuk dengan Google'}
            </button>
          </div>

          {showNonChurchSenderHint && (
            <div className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-3 leading-relaxed">
              Saat ini Anda masuk menggunakan <strong>{senderEmail}</strong>. Jika ingin pengirimnya dari akun gereja (
              <strong>{churchEmailsLabel}</strong>), klik <strong>Ganti Akun Google</strong> di atas lalu pilih salah satu akun gereja.
            </div>
          )}

          {authNotice && (
            <div
              role="alert"
              className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{authNotice}</span>
            </div>
          )}

          {/* Phase 1: Explicit User Confirmation */}
          {phase === 'confirm' && (
            <>
              <div className="space-y-2">
                {eligibleTargets.length === 0 ? (
                  <p className="text-sm text-[#57534E] leading-relaxed">
                    Tidak ada pendaftar dalam daftar ini yang mencantumkan alamat email. Anda dapat mengirim E-Tiket QR melalui WhatsApp.
                  </p>
                ) : (
                  <>
                    <p className="text-sm text-[#1C1917] leading-relaxed">
                      {isSingle ? (
                        <>
                          Kirim email berisi gambar QR Code dan detail tiket{' '}
                          <strong>{eligibleTargets[0].ticketCode}</strong> ke{' '}
                          <strong>{eligibleTargets[0].fullName}</strong> ({eligibleTargets[0].email})?
                        </>
                      ) : (
                        <>
                          Aplikasi akan mengirim email berisi QR Code tiket masing-masing ke{' '}
                          <strong>{eligibleTargets.length} alamat email jemaat</strong> di bawah ini:
                        </>
                      )}
                    </p>
                    {skippedNoEmailCount > 0 && (
                      <p className="text-xs text-[#78716C]">
                        ({skippedNoEmailCount} pendaftar tanpa email otomatis dilewati.)
                      </p>
                    )}

                    <div className="max-h-48 overflow-y-auto border border-[#ECE7DE] rounded-lg divide-y divide-[#ECE7DE] text-xs">
                      {eligibleTargets.map((rec) => (
                        <div
                          key={rec.emailHash}
                          className="px-3 py-2 flex items-center justify-between gap-2 bg-white"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#1C1917] truncate">{rec.fullName}</p>
                            <p className="text-[#57534E] truncate">{rec.email}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-semibold text-[#14362A]">{rec.ticketCode}</p>
                            <p className="text-[11px] text-[#78716C]">
                              {SERVICES[rec.serviceId].id === 'pagi' ? 'Pagi' : 'Sore'} · {rec.seatCount} kursi
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#ECE7DE]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!activeToken || eligibleTargets.length === 0 || connecting}
                  data-testid="confirm-send-qr-emails-btn"
                  onClick={() => void runSendBatch(eligibleTargets)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isSingle
                      ? 'Kirim Email QR Sekarang'
                      : `Kirim ${eligibleTargets.length} Email QR`}
                  </span>
                </button>
              </div>
            </>
          )}

          {/* Phase 2: Sending Progress */}
          {phase === 'sending' && (
            <div className="space-y-4 py-2">
              <div className="flex items-center gap-3 text-sm text-[#14362A] font-medium">
                <Loader2 className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
                <span className="tabular-nums">
                  Mengirim email {progressIndex} dari {batchQueue.length}...
                </span>
              </div>

              <div className="w-full h-2.5 bg-[#ECE7DE] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#14362A] transition-all duration-200"
                  style={{
                    width: `${batchQueue.length > 0 ? Math.round((progressIndex / batchQueue.length) * 100) : 0}%`,
                  }}
                />
              </div>

              <p className="text-xs text-[#57534E] truncate">
                Sedang memproses: <strong className="text-[#1C1917]">{currentRecipient}</strong>
              </p>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    cancelRequestedRef.current = true;
                  }}
                  className="px-4 py-2 text-xs font-semibold text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg hover:bg-[#FEE2E2] cursor-pointer"
                >
                  Hentikan Pengiriman
                </button>
              </div>
            </div>
          )}

          {/* Phase 3: Completion Summary */}
          {phase === 'done' && (
            <div className="space-y-4">
              <div
                className={`rounded-lg border p-4 flex items-start gap-3 ${
                  failedItems.length === 0
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                }`}
              >
                {failedItems.length === 0 ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#15803D]" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="text-sm space-y-1">
                  <p className="font-semibold">
                    {failedItems.length === 0
                      ? `Semua ${sentCount} email QR berhasil dikirim!`
                      : `Berhasil dikirim: ${sentCount} email · Gagal / belum terkirim: ${failedItems.length} email`}
                  </p>
                  <p className="text-xs opacity-90">
                    {senderEmail ? `Dikirim melalui ${senderEmail}.` : 'Pengiriman selesai diproses.'}
                  </p>
                </div>
              </div>

              {failedItems.length > 0 && (
                <div className="max-h-40 overflow-y-auto border border-[#FECACA] bg-[#FEF2F2]/50 rounded-lg divide-y divide-[#FECACA] text-xs">
                  {failedItems.map((item) => (
                    <div key={item.record.emailHash} className="px-3 py-2">
                      <p className="font-semibold text-[#991B1B]">
                        {item.record.fullName} ({item.record.email})
                      </p>
                      <p className="text-[#7F1D1D]">{item.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#ECE7DE]">
                {failedItems.length > 0 && activeToken && (
                  <button
                    type="button"
                    onClick={() => void runSendBatch(failedItems.map((f) => f.record))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-[#14362A] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>Kirim Ulang yang Gagal ({failedItems.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] cursor-pointer"
                >
                  Selesai
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
