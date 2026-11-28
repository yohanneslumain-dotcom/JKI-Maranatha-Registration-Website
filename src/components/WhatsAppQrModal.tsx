import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageCircle,
  PowerOff,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
  X,
} from 'lucide-react';
import { SERVICES } from '../constants/eventConfig';
import {
  connectWhatsAppBot,
  disconnectWhatsAppBot,
  getWhatsAppBotStatus,
  sendQrTicketWhatsApp,
  WhatsAppBotNotConnectedError,
  WhatsAppBotStatus,
  WhatsAppServerUnavailableError,
} from '../services/whatsappService';
import { RegistrationRecord } from '../utils/registrationValidation';
import { normalizeWhatsAppPhone } from '../utils/whatsappFormatting';

interface WhatsAppQrModalProps {
  targets: RegistrationRecord[];
  onSentRecord: (emailHash: string) => void;
  onClose: () => void;
}

interface FailedItem {
  record: RegistrationRecord;
  reason: string;
}

export const WhatsAppQrModal: React.FC<WhatsAppQrModalProps> = ({
  targets,
  onSentRecord,
  onClose,
}) => {
  const [phase, setPhase] = useState<'confirm' | 'sending' | 'done'>('confirm');
  const [botStatus, setBotStatus] = useState<WhatsAppBotStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connectingBot, setConnectingBot] = useState(false);
  const [serverUnavailableMsg, setServerUnavailableMsg] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [progressIndex, setProgressIndex] = useState(0);
  const [currentRecipient, setCurrentRecipient] = useState('');
  const [sentCount, setSentCount] = useState(0);
  const [failedItems, setFailedItems] = useState<FailedItem[]>([]);
  const [batchQueue, setBatchQueue] = useState<RegistrationRecord[]>(targets);
  const cancelRequestedRef = useRef(false);

  const fetchStatus = useCallback(async (silent = false) => {
    if (!silent) setLoadingStatus(true);
    try {
      const next = await getWhatsAppBotStatus();
      setBotStatus(next);
      setServerUnavailableMsg(null);
      if (next.lastError) {
        setStatusError(next.lastError);
      }
    } catch (err) {
      if (err instanceof WhatsAppServerUnavailableError) {
        setServerUnavailableMsg(err.message);
      } else {
        setStatusError(err instanceof Error ? err.message : 'Gagal memeriksa status Bot WA.');
      }
    } finally {
      if (!silent) setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus(false);
  }, [fetchStatus]);

  // Poll live status while pairing QR is awaited or connecting
  useEffect(() => {
    if (
      serverUnavailableMsg ||
      !botStatus ||
      (botStatus.status !== 'connecting' && botStatus.status !== 'qr_ready')
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      void fetchStatus(true);
    }, 2000);

    return () => window.clearInterval(timer);
  }, [botStatus, serverUnavailableMsg, fetchStatus]);

  const handleConnectBot = async () => {
    setStatusError(null);
    setConnectingBot(true);
    try {
      const next = await connectWhatsAppBot();
      setBotStatus(next);
      setServerUnavailableMsg(null);
    } catch (err) {
      if (err instanceof WhatsAppServerUnavailableError) {
        setServerUnavailableMsg(err.message);
      } else {
        setStatusError(err instanceof Error ? err.message : 'Gagal menghubungkan Bot WA.');
      }
    } finally {
      setConnectingBot(false);
    }
  };

  const handleDisconnectBot = async () => {
    setStatusError(null);
    setConnectingBot(true);
    try {
      const next = await disconnectWhatsAppBot();
      setBotStatus(next);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Gagal memutuskan Bot WA.');
    } finally {
      setConnectingBot(false);
    }
  };

  const runSendBatch = async (queue: RegistrationRecord[]) => {
    if (botStatus?.status !== 'connected') {
      setStatusError('Hubungkan dan scan QR Bot WhatsApp terlebih dahulu sebelum mengirim.');
      return;
    }

    cancelRequestedRef.current = false;
    setBatchQueue(queue);
    setPhase('sending');
    setProgressIndex(0);
    setSentCount(0);
    setFailedItems([]);
    setStatusError(null);

    let localSent = 0;
    const localFailed: FailedItem[] = [];

    for (let i = 0; i < queue.length; i += 1) {
      if (cancelRequestedRef.current) {
        for (let rem = i; rem < queue.length; rem += 1) {
          localFailed.push({
            record: queue[rem],
            reason: 'Pengiriman dihentikan oleh panitia sebelum pesan ini diproses.',
          });
        }
        break;
      }

      const rec = queue[i];
      setProgressIndex(i + 1);
      setCurrentRecipient(`${rec.fullName} (${rec.phone})`);

      try {
        await sendQrTicketWhatsApp(rec);
        localSent += 1;
        setSentCount(localSent);
        onSentRecord(rec.emailHash);
      } catch (err) {
        if (err instanceof WhatsAppBotNotConnectedError) {
          setStatusError(err.message);
          void fetchStatus(true);
          for (let rem = i; rem < queue.length; rem += 1) {
            localFailed.push({
              record: queue[rem],
              reason: 'Koneksi Bot WhatsApp terputus.',
            });
          }
          break;
        }
        localFailed.push({
          record: rec,
          reason: err instanceof Error ? err.message : 'Gagal mengirim pesan WhatsApp.',
        });
      }

      // Polite pause between WA messages to reduce spam-block risk on free WA Bot numbers
      if (i < queue.length - 1 && !cancelRequestedRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 1600));
      }
    }

    setFailedItems(localFailed);
    setPhase('done');
  };

  const isSingle = targets.length === 1;
  const isBotConnected = botStatus?.status === 'connected';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-qr-modal-title"
      data-testid="wa-qr-modal"
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-lg w-full overflow-hidden my-auto">
        {/* Header */}
        <div className="bg-[#14362A] text-[#FAF8F4] px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="w-5 h-5 text-[#F6DF9E] shrink-0" aria-hidden="true" />
            <div>
              <h2 id="wa-qr-modal-title" className="font-serif text-lg font-semibold leading-tight">
                {isSingle ? 'Kirim E-Tiket QR via Bot WA' : `Kirim E-Tiket QR ke ${targets.length} WhatsApp`}
              </h2>
              <p className="text-xs text-[#D6D3D1]">
                {isBotConnected && botStatus?.botPhone
                  ? `Bot aktif: ${botStatus.botPhone}`
                  : 'Gratis tanpa API berbayar · Gunakan nomor khusus bot'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={phase === 'sending'}
            onClick={onClose}
            aria-label="Tutup dialog kirim WhatsApp QR"
            className="p-1.5 rounded-lg text-[#D6D3D1] hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Server Unavailable Warning (e.g. if opened on static Vercel host) */}
          {serverUnavailableMsg ? (
            <div
              role="alert"
              className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-3.5 space-y-2 leading-relaxed"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold">Server Bot WhatsApp Tidak Aktif di Host Ini</p>
                  <p>{serverUnavailableMsg}</p>
                  <p>
                    Jalankan aplikasi lewat server Node.js (misalnya langsung dari preview ini atau jalankan{' '}
                    <code className="font-mono bg-white/80 px-1 rounded">npm start</code> di VPS / Railway / Render / laptop panitia) agar Bot WA tetap terhubung.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* Bot Pairing & Status Panel */
            <div className="bg-[#FAF8F4] border border-[#E6DFD3] rounded-lg p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold text-[#1C1917] flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-[#14362A]" aria-hidden="true" />
                    <span>
                      {loadingStatus
                        ? 'Memeriksa status Bot WhatsApp...'
                        : isBotConnected
                          ? `Bot WA Terhubung (${botStatus?.botPhone || 'Aktif'})`
                          : botStatus?.status === 'qr_ready'
                            ? 'Scan QR dengan WhatsApp Nomor Bot'
                            : botStatus?.status === 'connecting'
                              ? 'Menyiapkan QR Perangkat Tertaut...'
                              : 'Bot WhatsApp Belum Terhubung'}
                    </span>
                  </p>
                  <p className="text-[#57534E]">
                    {isBotConnected
                      ? 'Bot siap mengirimkan gambar QR Code tiket langsung ke WhatsApp jemaat.'
                      : 'Gunakan nomor HP/SIM khusus bot gereja (bukan nomor pribadi), lalu tautkan lewat menu Perangkat Tertaut.'}
                  </p>
                </div>

                {!loadingStatus && (
                  <div className="shrink-0">
                    {isBotConnected ? (
                      <button
                        type="button"
                        disabled={connectingBot || phase === 'sending'}
                        onClick={() => void handleDisconnectBot()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#991B1B] bg-white border border-[#FECACA] rounded-lg hover:bg-[#FEF2F2] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <PowerOff className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{connectingBot ? 'Memutuskan...' : 'Putuskan Bot'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={connectingBot || phase === 'sending'}
                        data-testid="connect-wa-bot-btn"
                        onClick={() => void handleConnectBot()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {connectingBot || botStatus?.status === 'connecting' ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            <span>Menghubungkan...</span>
                          </>
                        ) : (
                          <>
                            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {botStatus?.status === 'qr_ready' ? 'Muat Ulang QR' : 'Hubungkan Bot WA'}
                            </span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Pairing QR Code View */}
              {botStatus?.status === 'qr_ready' && botStatus.qrDataUrl && (
                <div
                  data-testid="wa-pairing-qr-box"
                  className="bg-white border border-[#D6CEBE] rounded-lg p-4 flex flex-col sm:flex-row items-center gap-4"
                >
                  <img
                    src={botStatus.qrDataUrl}
                    alt="QR Code untuk menautkan WhatsApp Bot Panitia"
                    className="w-40 h-40 rounded-lg border border-[#ECE7DE] bg-white p-1.5 shrink-0"
                  />
                  <div className="text-xs text-[#44403C] space-y-1.5 leading-relaxed">
                    <p className="font-semibold text-[#14362A]">
                      Cara Menautkan Nomor Bot WA:
                    </p>
                    <ol className="list-decimal list-inside space-y-1">
                      <li>Buka aplikasi <strong>WhatsApp</strong> di HP nomor khusus bot gereja.</li>
                      <li>Buka menu <strong>Perangkat Tertaut</strong> (Linked Devices).</li>
                      <li>Ketuk <strong>Tautkan Perangkat</strong> lalu arahkan kamera ke QR di samping.</li>
                    </ol>
                  </div>
                </div>
              )}
            </div>
          )}

          {statusError && (
            <div
              role="alert"
              className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{statusError}</span>
            </div>
          )}

          {/* Phase 1: Explicit User Confirmation */}
          {phase === 'confirm' && (
            <>
              <div className="space-y-2">
                <p className="text-sm text-[#1C1917] leading-relaxed">
                  {isSingle ? (
                    <>
                      Kirim pesan WhatsApp berisi gambar QR Code dan detail tiket{' '}
                      <strong>{targets[0].ticketCode}</strong> ke{' '}
                      <strong>{targets[0].fullName}</strong> ({targets[0].phone})?
                    </>
                  ) : (
                    <>
                      Bot WA akan mengirimkan gambar QR Code tiket masing-masing dengan jeda aman ke{' '}
                      <strong>{targets.length} nomor WhatsApp jemaat</strong> di bawah ini:
                    </>
                  )}
                </p>

                <div className="max-h-44 overflow-y-auto border border-[#ECE7DE] rounded-lg divide-y divide-[#ECE7DE] text-xs">
                  {targets.map((rec) => {
                    const normalized = normalizeWhatsAppPhone(rec.phone);
                    return (
                      <div
                        key={rec.emailHash}
                        className="px-3 py-2 flex items-center justify-between gap-2 bg-white"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1C1917] truncate">{rec.fullName}</p>
                          <p className="text-[#57534E] truncate">
                            {rec.phone}
                            {normalized ? ` (${normalized.display})` : ' · Nomor perlu dicek'}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono font-semibold text-[#14362A]">{rec.ticketCode}</p>
                          <p className="text-[11px] text-[#78716C]">
                            {SERVICES[rec.serviceId].id === 'pagi' ? 'Pagi' : 'Sore'} · {rec.seatCount} kursi
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                  disabled={!isBotConnected || targets.length === 0 || Boolean(serverUnavailableMsg)}
                  data-testid="confirm-send-qr-wa-btn"
                  onClick={() => void runSendBatch(targets)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isSingle ? 'Kirim QR via WA Sekarang' : `Kirim ${targets.length} QR via WA`}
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
                  Mengirim WhatsApp {progressIndex} dari {batchQueue.length}...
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
                Sedang mengirim ke: <strong className="text-[#1C1917]">{currentRecipient}</strong>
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
                      ? `Semua ${sentCount} pesan QR WhatsApp berhasil dikirim!`
                      : `Berhasil dikirim: ${sentCount} pesan · Gagal: ${failedItems.length} pesan`}
                  </p>
                  <p className="text-xs opacity-90">
                    {botStatus?.botPhone
                      ? `Dikirim dari Bot WA ${botStatus.botPhone}.`
                      : 'Pengiriman selesai diproses.'}
                  </p>
                </div>
              </div>

              {failedItems.length > 0 && (
                <div className="max-h-40 overflow-y-auto border border-[#FECACA] bg-[#FEF2F2]/50 rounded-lg divide-y divide-[#FECACA] text-xs">
                  {failedItems.map((item) => (
                    <div key={item.record.emailHash} className="px-3 py-2">
                      <p className="font-semibold text-[#991B1B]">
                        {item.record.fullName} ({item.record.phone})
                      </p>
                      <p className="text-[#7F1D1D]">{item.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#ECE7DE]">
                {failedItems.length > 0 && isBotConnected && (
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
