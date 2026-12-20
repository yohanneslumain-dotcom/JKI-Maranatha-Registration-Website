import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { GOOGLE_SHEET_CONFIG, SERVICES } from '../constants/eventConfig';
import {
  deleteRecordsFromGoogleSheet,
  markDeletedRecordsOnServer,
  SheetsApiDisabledError,
  SheetsAuthError,
} from '../services/googleSheetsService';
import { deleteRegistrationAndReleaseSeats } from '../services/registrationService';
import {
  ExactDuplicateCluster,
  findExactDuplicateClusters,
  getDefaultSelectedDuplicateHashes,
} from '../utils/duplicateNameCleanup';
import { isSyntheticSheetEmail } from '../utils/googleSheetAppend';
import { normalizeSheetContentKey } from '../utils/googleSheetImport';
import { hasRealEmail, hasRealPhone, RegistrationRecord } from '../utils/registrationValidation';

interface DuplicateCleanupModalProps {
  records: RegistrationRecord[];
  sheetsToken: string | null;
  onConnectGoogle: () => Promise<string | null>;
  onTokenInvalidated: () => void;
  onCleanupComplete: (summaryText: string) => void;
  onClose: () => void;
}

function formatRegistrationDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

export const DuplicateCleanupModal: React.FC<DuplicateCleanupModalProps> = ({
  records,
  sheetsToken,
  onConnectGoogle,
  onTokenInvalidated,
  onCleanupComplete,
  onClose,
}) => {
  const clusters: ExactDuplicateCluster[] = useMemo(
    () => findExactDuplicateClusters(records),
    [records]
  );

  const [selectedHashes, setSelectedHashes] = useState<Set<string>>(
    () => new Set(getDefaultSelectedDuplicateHashes(clusters))
  );
  const [confirmingFinal, setConfirmingFinal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [errorState, setErrorState] = useState<{
    text: string;
    consoleUrl?: string;
    consoleLabel?: string;
  } | null>(null);

  useEffect(() => {
    const validHashes = new Set<string>();
    for (const c of clusters) {
      for (const item of c.items) {
        validHashes.add(item.record.emailHash);
      }
    }
    setSelectedHashes((prev) => {
      const next = new Set<string>();
      for (const h of prev) {
        if (validHashes.has(h)) next.add(h);
      }
      return next;
    });
  }, [clusters]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting && !connectingGoogle) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleting, connectingGoogle, onClose]);

  const recordByHash = useMemo(() => {
    const map = new Map<string, RegistrationRecord>();
    for (const rec of records) {
      map.set(rec.emailHash, rec);
    }
    return map;
  }, [records]);

  const selectedRecords = useMemo(() => {
    const list: RegistrationRecord[] = [];
    for (const hash of selectedHashes) {
      const rec = recordByHash.get(hash);
      if (rec) list.push(rec);
    }
    return list;
  }, [selectedHashes, recordByHash]);

  const selectedSeatsCount = useMemo(
    () => selectedRecords.reduce((sum, r) => sum + r.seatCount, 0),
    [selectedRecords]
  );

  const toggleHash = (emailHash: string) => {
    if (deleting) return;
    setConfirmingFinal(false);
    setErrorState(null);
    setSelectedHashes((prev) => {
      const next = new Set(prev);
      if (next.has(emailHash)) next.delete(emailHash);
      else next.add(emailHash);
      return next;
    });
  };

  const handleSelectRecommended = () => {
    if (deleting) return;
    setConfirmingFinal(false);
    setSelectedHashes(new Set(getDefaultSelectedDuplicateHashes(clusters)));
  };

  const handleClearSelection = () => {
    if (deleting) return;
    setConfirmingFinal(false);
    setSelectedHashes(new Set());
  };

  const handleConnectInsideModal = async () => {
    setConnectingGoogle(true);
    setErrorState(null);
    try {
      await onConnectGoogle();
    } catch (err) {
      setErrorState({
        text: err instanceof Error ? err.message : 'Gagal menghubungkan akun Google.',
      });
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleExecuteCleanup = async () => {
    if (selectedRecords.length === 0 || deleting) return;
    setDeleting(true);
    setErrorState(null);

    let sheetResultSummary = '';
    try {
      if (sheetsToken) {
        const sheetRes = await deleteRecordsFromGoogleSheet(sheetsToken, selectedRecords);
        const totalSheetDeleted = sheetRes.deletedMainRows + sheetRes.deletedCheckInRows;
        sheetResultSummary =
          totalSheetDeleted > 0
            ? ` serta menghapus ${sheetRes.deletedMainRows} baris di Form_Responses${
                sheetRes.deletedCheckInRows > 0
                  ? ` (+${sheetRes.deletedCheckInRows} baris check-in)`
                  : ''
              }`
            : ' (baris duplikat tidak ditemukan lagi di Google Sheet)';
      }
    } catch (err) {
      setDeleting(false);
      setConfirmingFinal(false);
      if (err instanceof SheetsAuthError) {
        onTokenInvalidated();
        setErrorState({
          text: 'Sesi Google Sheet berakhir atau izin belum mencukupi. Klik "Sambungkan Google Sheet" di bawah lalu coba lagi (belum ada data yang dihapus).',
        });
      } else {
        setErrorState({
          text:
            err instanceof Error
              ? `${err.message} (Penghapusan dibatalkan agar data Web dan Google Sheet tetap sinkron.)`
              : 'Gagal menghapus baris di Google Sheet. Penghapusan dibatalkan.',
          consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
          consoleLabel:
            err instanceof SheetsApiDisabledError
              ? 'Aktifkan Google Sheets API di Google Cloud Console'
              : undefined,
        });
      }
      return;
    }

    const selectedHashSet = new Set(selectedRecords.map((r) => r.emailHash));
    const survivingContentKeys = new Set(
      records
        .filter((r) => !selectedHashSet.has(r.emailHash))
        .map((r) => normalizeSheetContentKey(r.serviceId, r.fullName, r.phone))
    );

    let deletedDbCount = 0;
    let releasedSeats = 0;
    let dbErrorCount = 0;
    const deletedHashes: string[] = [];

    for (const rec of selectedRecords) {
      try {
        const key = normalizeSheetContentKey(rec.serviceId, rec.fullName, rec.phone);
        const writtenHashes = await deleteRegistrationAndReleaseSeats(rec, {
          suppressContentKey: !survivingContentKeys.has(key),
        });
        deletedHashes.push(...writtenHashes);
        deletedDbCount += 1;
        releasedSeats += rec.seatCount;
      } catch {
        dbErrorCount += 1;
      }
    }

    if (deletedHashes.length > 0) {
      await markDeletedRecordsOnServer(deletedHashes);
    }
    setDeleting(false);

    if (deletedDbCount === 0 && dbErrorCount > 0) {
      setErrorState({
        text: 'Gagal menghapus data pendaftar dari database. Pastikan koneksi internet stabil lalu coba lagi.',
      });
      return;
    }

    const summary = `Berhasil menghapus ${deletedDbCount} data duplikat 100% sama dan mengembalikan ${releasedSeats} kursi ke kuota sesi${sheetResultSummary}${
      dbErrorCount > 0 ? `. (${dbErrorCount} data gagal dihapus dari database.)` : '.'
    }`;
    onCleanupComplete(summary);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-cleanup-title"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E6DFD3] bg-[#FAF8F4] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.12em] text-[#785927] uppercase mb-1">
              Pemeriksaan Duplikat 100% Sama
            </p>
            <h2
              id="duplicate-cleanup-title"
              className="font-serif text-2xl font-semibold text-[#14362A]"
            >
              Bersihkan Nama 100% Sama
            </h2>
            <p className="text-xs text-[#57534E] mt-1">
              Hanya berlaku jika <strong>Nama Pendaftar 100% sama</strong> dan berada pada <strong>sesi ibadah yang sama</strong> (selain itu tetap aman). Data utama terbaik ditandai{' '}
              <strong className="text-[#14362A]">Pertahankan</strong>.
            </p>
          </div>
          <button
            type="button"
            disabled={deleting || connectingGoogle}
            onClick={onClose}
            aria-label="Tutup modal pembersihan duplikat"
            className="p-2 rounded-lg text-[#78716C] hover:text-[#1C1917] hover:bg-[#ECE7DE] cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Google Sheet Sync Connection Status */}
          {sheetsToken ? (
            <div className="p-3.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-xs text-[#14532D] flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#15803D]" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  Google Sheet tersambung ({GOOGLE_SHEET_CONFIG.spreadsheetTitle})
                </p>
                <p className="mt-0.5 text-[#166534]">
                  Baris duplikat yang Anda pilih akan dihapus bersamaan dari database web dan Google Sheet agar tidak tertarik ulang oleh sinkronisasi otomatis.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-xs text-[#92400E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Akun Google Sheet belum tersambung</p>
                  <p className="mt-0.5 leading-relaxed">
                    Sambungkan akun Google Editor Sheet agar baris yang dihapus di web ikut terhapus di{' '}
                    <strong>{GOOGLE_SHEET_CONFIG.spreadsheetTitle}</strong> (jika belum disambungkan, baris di Google Sheet bisa tertarik kembali secara otomatis).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={connectingGoogle || deleting}
                onClick={() => void handleConnectInsideModal()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                {connectingGoogle ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Menyambungkan...</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sambungkan Google Sheet</span>
                  </>
                )}
              </button>
            </div>
          )}

          {errorState && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B] flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="leading-relaxed">{errorState.text}</p>
                {errorState.consoleUrl && (
                  <a
                    href={errorState.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline underline-offset-4 hover:text-[#7F1D1D]"
                  >
                    <span>{errorState.consoleLabel || 'Buka Google Cloud Console'}</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}

          {clusters.length === 0 ? (
            <div className="py-12 text-center bg-[#FAF8F4] border border-[#E6DFD3] rounded-xl px-6">
              <CheckCircle2 className="w-10 h-10 text-[#15803D] mx-auto mb-3" aria-hidden="true" />
              <p className="font-serif text-lg font-semibold text-[#14362A] mb-1">
                Tidak Ada Nama 100% Sama
              </p>
              <p className="text-sm text-[#57534E]">
                Semua data pendaftar saat ini sudah unik dan bebas dari duplikasi 100%.
              </p>
            </div>
          ) : (
            <>
              {/* Quick Selection Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF8F4] border border-[#E6DFD3] rounded-lg px-4 py-3">
                <div className="text-xs text-[#57534E] tabular-nums">
                  Ditemukan <strong className="text-[#14362A]">{clusters.length} kelompok</strong> nama 100% sama ·{' '}
                  Terpilih untuk dihapus:{' '}
                  <strong className="text-[#991B1B]">
                    {selectedRecords.length} data ({selectedSeatsCount} kursi)
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleSelectRecommended}
                    className="px-3 py-1.5 text-xs font-semibold text-[#14362A] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] cursor-pointer disabled:opacity-50"
                  >
                    Pilih Rekomendasi Hapus
                  </button>
                  <button
                    type="button"
                    disabled={deleting || selectedRecords.length === 0}
                    onClick={handleClearSelection}
                    className="px-3 py-1.5 text-xs font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer disabled:opacity-50"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              {/* Duplicate Clusters */}
              <div className="space-y-4">
                {clusters.map((cluster) => (
                  <div
                    key={cluster.id}
                    className="border border-[#E6DFD3] rounded-xl overflow-hidden bg-white"
                  >
                    <div className="px-4 py-2.5 bg-[#F3EFE8] border-b border-[#E6DFD3] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-serif font-semibold text-base text-[#14362A]">
                          {cluster.displayName}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#14362A] text-white">
                          {cluster.items[0]?.record.serviceId === 'pagi' ? 'Sesi Pagi' : 'Sesi Sore'}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-[#D6CEBE] text-[#785927]">
                          {cluster.kind === 'exact_primary'
                            ? '100% Nama Pendaftar Sama'
                            : '100% Sama (Pendaftar vs Pendamping)'}
                        </span>
                      </div>
                      {!cluster.defaultSelectExtraForDeletion && (
                        <span className="text-[11px] font-medium text-[#92400E]">
                          Periksa manual sebelum mencentang hapus
                        </span>
                      )}
                    </div>

                    <div className="divide-y divide-[#ECE7DE]">
                      {cluster.items.map((item) => {
                        const rec = item.record;
                        const isChecked = selectedHashes.has(rec.emailHash);
                        const fromSheet = isSyntheticSheetEmail(rec.email);

                        return (
                          <label
                            key={rec.emailHash}
                            className={`flex items-start gap-3 px-4 py-3 text-sm transition-colors cursor-pointer ${
                              isChecked
                                ? 'bg-[#FEF2F2]/60'
                                : item.recommendedAction === 'keep'
                                  ? 'bg-[#F0FDF4]/40'
                                  : 'hover:bg-[#FAF8F4]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={deleting}
                              onChange={() => toggleHash(rec.emailHash)}
                              aria-label={`Pilih hapus ${rec.fullName} (${rec.ticketCode})`}
                              className="mt-1 w-4 h-4 accent-[#991B1B] cursor-pointer shrink-0"
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#1C1917]">{rec.fullName}</span>
                                <span className="font-mono text-xs font-semibold text-[#14362A]">
                                  {rec.ticketCode}
                                </span>
                                {item.recommendedAction === 'keep' ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-[#DCFCE7] text-[#166534]">
                                    <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                                    Pertahankan
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#FEE2E2] text-[#991B1B]">
                                    Rekomendasi Hapus
                                  </span>
                                )}
                                {rec.checkedIn && (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#14362A] text-white">
                                    Sudah Check-In
                                  </span>
                                )}
                                <span className="text-[11px] text-[#78716C] border border-[#E6DFD3] px-1.5 py-0.5 rounded">
                                  {fromSheet ? 'Sumber: Sheet' : 'Sumber: Web'}
                                </span>
                              </div>

                              <p className="text-xs text-[#44403C] tabular-nums">
                                <strong className="text-[#1C1917]">
                                  {SERVICES[rec.serviceId].shortLabel}
                                </strong>{' '}
                                · {rec.seatCount} kursi ·{' '}
                                {hasRealEmail(rec.email) ? rec.email : 'Tanpa email'} ·{' '}
                                {hasRealPhone(rec.phone) ? rec.phone : 'Tanpa WA'} ·{' '}
                                {formatRegistrationDate(rec.createdAtMs)}
                              </p>

                              {rec.companions.length > 0 && (
                                <p className="text-xs text-[#57534E]">
                                  Rombongan: {rec.companions.join(', ')}
                                </p>
                              )}

                              <p className="text-[11px] text-[#78716C]">{item.reason}</p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E6DFD3] bg-[#FAF8F4] space-y-3">
          {confirmingFinal && selectedRecords.length > 0 && (
            <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="font-medium leading-relaxed">
                Konfirmasi akhir: Hapus permanen <strong>{selectedRecords.length} data duplikat</strong> &amp; kembalikan{' '}
                <strong>{selectedSeatsCount} kursi</strong>
                {sheetsToken ? ' (dari Database Web & Google Sheet)?' : ' (dari Database Web)?'}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmingFinal(false)}
                  className="px-3 py-1.5 text-xs font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg cursor-pointer"
                >
                  Cek Lagi
                </button>
                <button
                  type="button"
                  data-testid="confirm-execute-duplicate-cleanup-btn"
                  disabled={deleting}
                  onClick={() => void handleExecuteCleanup()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] cursor-pointer disabled:opacity-60"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ya, Hapus Sekarang</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={deleting}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer disabled:opacity-50"
            >
              Tutup
            </button>
            {clusters.length > 0 && !confirmingFinal && (
              <button
                type="button"
                data-testid="request-duplicate-cleanup-btn"
                disabled={selectedRecords.length === 0 || deleting || connectingGoogle}
                onClick={() => {
                  setErrorState(null);
                  setConfirmingFinal(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>
                  Hapus {selectedRecords.length} Duplikat ({selectedSeatsCount} Kursi)
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
