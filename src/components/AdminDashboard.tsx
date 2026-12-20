import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Download,
  DownloadCloud,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { DuplicateCleanupModal } from './DuplicateCleanupModal';
import { EditRegistrationModal } from './EditRegistrationModal';
import { EmailQrModal } from './EmailQrModal';
import { QrCheckInModal, QrSheetSyncFeedback } from './QrCheckInModal';
import { TicketQrModal } from './TicketQrModal';
import { WhatsAppQrModal } from './WhatsAppQrModal';
import { workspaceOAuthConfig } from '../constants/workspaceOAuthConfig';
import {
  auth,
  clearCachedAccessToken,
  getCachedAccessToken,
  getCachedWorkspaceEmail,
  signInAdminWithPassword,
  signInWithGoogleWorkspace,
  signOutAdmin,
} from '../firebase';
import {
  ADMIN_BOOTSTRAP_EMAILS,
  CHURCH_WORKSPACE_EMAILS,
  COMMITTEE_PORTAL_EMAIL,
  GOOGLE_SHEET_CONFIG,
  SERVICE_LIST,
  SERVICES,
  ServiceId,
} from '../constants/eventConfig';
import {
  deleteRegistrationAndReleaseSeats,
  subscribeAllRegistrations,
  syncAdminNameIndexToServer,
  toggleRegistrationCheckIn,
  updateServiceQuotaAdmin,
} from '../services/registrationService';
import {
  appendMissingRegistrationsToGoogleSheet,
  deleteRecordsFromGoogleSheet,
  fetchServerRawSheetRows,
  getServerSheetSyncStatus,
  importNewRowsFromSheetValues,
  markDeletedRecordsOnServer,
  readSheetPreview,
  ServerSheetSyncStatus,
  SheetsApiDisabledError,
  SheetsAuthError,
  SheetServerUnavailableError,
  SheetSyncPreview,
  syncCheckInRecordsToSessionTabs,
  triggerServerSheetSyncNow,
} from '../services/googleSheetsService';
import {
  findExactDuplicateClusters,
  getDefaultSelectedDuplicateHashes,
} from '../utils/duplicateNameCleanup';
import { findRecordsMissingFromSheet } from '../utils/googleSheetAppend';
import { defaultCheckInTabTitle, resolveCheckInTabTitle } from '../utils/googleSheetCheckIn';
import { normalizeSheetContentKey } from '../utils/googleSheetImport';
import {
  buildRegistrationCsv,
  calculateQuotaSummary,
  hasRealEmail,
  hasRealPhone,
  RegistrationRecord,
  ServiceQuotaState,
  shouldAutoCloseSession,
} from '../utils/registrationValidation';

interface AdminDashboardProps {
  quotas: Record<ServiceId, ServiceQuotaState>;
}

const GoogleSignInButton: React.FC<{
  label: string;
  onClick: () => void;
  disabled?: boolean;
}> = ({ label, onClick, disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="w-full inline-flex items-center justify-center gap-3 px-5 py-3 text-sm font-medium text-[#1F1F1F] bg-white border border-[#747775] rounded-lg hover:bg-[#F8F9FA] active:bg-[#EFEFEF] transition-colors cursor-pointer disabled:opacity-60"
  >
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-5 h-5 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
    <span>{label}</span>
  </button>
);

interface AuthErrorState {
  message: string;
  consoleUrl?: string;
  consoleLabel?: string;
}

function formatFirebaseAuthError(
  err: unknown,
  firebaseProjectId: string
): AuthErrorState {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/operation-not-allowed' || rawMessage.includes('auth/operation-not-allowed')) {
    return {
      message:
        'Metode login Email/Password belum diaktifkan di Firebase Console. Aktifkan provider Email/Password lalu tambahkan akun panitia (panitia@jkimaranatha.org) beserta password panitia.',
      consoleUrl: `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`,
      consoleLabel: 'Buka Pengaturan Sign-in Method di Firebase Console',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    rawMessage.includes('auth/invalid-credential') ||
    rawMessage.includes('auth/wrong-password') ||
    rawMessage.includes('auth/user-not-found')
  ) {
    return {
      message: `Password panitia salah, atau akun panitia (${COMMITTEE_PORTAL_EMAIL}) belum ditambahkan pada menu Users di Firebase Console.`,
      consoleUrl: `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/users`,
      consoleLabel: 'Kelola Akun Panitia di Firebase Console',
    };
  }
  if (code === 'auth/too-many-requests' || rawMessage.includes('auth/too-many-requests')) {
    return {
      message: 'Terlalu banyak percobaan password salah. Mohon tunggu beberapa menit lalu coba lagi.',
    };
  }
  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return {
      message: `Domain "${currentHost || 'ini'}" belum diizinkan pada pengaturan Firebase Authentication (proyek ${firebaseProjectId}). Tambahkan "${currentHost}" di Authorized domains pada Firebase Console.`,
      consoleUrl: `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`,
      consoleLabel: 'Buka Pengaturan Authorized Domains di Firebase Console',
    };
  }
  if (code === 'auth/popup-blocked' || rawMessage.includes('auth/popup-blocked')) {
    return {
      message: 'Pop-up izin Google Sheets diblokir oleh browser. Izinkan pop-up untuk situs ini lalu coba lagi.',
    };
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    rawMessage.includes('auth/popup-closed-by-user')
  ) {
    return {
      message: 'Jendela login Google ditutup sebelum proses selesai. Silakan coba lagi.',
    };
  }
  return {
    message: rawMessage || 'Gagal masuk ke Portal Panitia.',
  };
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ quotas }) => {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [portalPassword, setPortalPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);
  const [sheetsToken, setSheetsToken] = useState<string | null>(() => getCachedAccessToken());
  const [workspaceEmail, setWorkspaceEmail] = useState<string | null>(() => getCachedWorkspaceEmail());
  const [records, setRecords] = useState<RegistrationRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceId>('all');
  const [pendingDelete, setPendingDelete] = useState<RegistrationRecord | null>(null);
  const [deleteErrorMsg, setDeleteErrorMsg] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<RegistrationRecord | null>(null);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [showDuplicateCleanup, setShowDuplicateCleanup] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [qrPreviewRecord, setQrPreviewRecord] = useState<RegistrationRecord | null>(null);
  const [emailQrTargets, setEmailQrTargets] = useState<RegistrationRecord[] | null>(null);
  const [sentEmailHashes, setSentEmailHashes] = useState<Record<string, boolean>>({});
  const [waQrTargets, setWaQrTargets] = useState<RegistrationRecord[] | null>(null);
  const [sentWaHashes, setSentWaHashes] = useState<Record<string, boolean>>({});

  // Google Sheets Sync & Preview states
  const [sheetPreview, setSheetPreview] = useState<SheetSyncPreview | null>(null);
  const [serverSheetRows, setServerSheetRows] = useState<string[][] | null>(null);
  const [missingForSheet, setMissingForSheet] = useState<RegistrationRecord[] | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [syncingCheckInSheet, setSyncingCheckInSheet] = useState(false);
  const [pullingSheet, setPullingSheet] = useState(false);
  const [serverSheetSync, setServerSheetSync] = useState<ServerSheetSyncStatus | null>(null);
  const [serverSyncSupported, setServerSyncSupported] = useState(true);
  const [showSyncConfirm, setShowSyncConfirm] = useState(false);
  const [showCheckInSyncConfirm, setShowCheckInSyncConfirm] = useState(false);
  const [sheetStatusMsg, setSheetStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
    consoleUrl?: string;
    consoleLabel?: string;
  } | null>(null);
  const autoClosingRef = useRef<Record<ServiceId, boolean>>({
    pagi: false,
    sore: false,
  });
  const recordsRef = useRef<RegistrationRecord[]>([]);
  recordsRef.current = records;

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setSheetsToken(null);
        setWorkspaceEmail(null);
        setSheetPreview(null);
      } else {
        setSheetsToken(getCachedAccessToken());
        setWorkspaceEmail(getCachedWorkspaceEmail());
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setRecords([]);
      setPermissionDenied(false);
      return;
    }

    setLoadingRecords(true);
    setPermissionDenied(false);
    const unsub = subscribeAllRegistrations(
      (list) => {
        setRecords(list);
        setLoadingRecords(false);
      },
      () => {
        setPermissionDenied(true);
        setLoadingRecords(false);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady || !user || permissionDenied || loadingRecords) return;
    void syncAdminNameIndexToServer(records);
  }, [authReady, user, permissionDenied, loadingRecords, records]);

  useEffect(() => {
    if (!authReady || !user || permissionDenied) return;

    (['pagi', 'sore'] as const).forEach((sid) => {
      const q = quotas[sid];
      if (!shouldAutoCloseSession(q)) {
        autoClosingRef.current[sid] = false;
        return;
      }
      if (autoClosingRef.current[sid]) return;
      autoClosingRef.current[sid] = true;
      void updateServiceQuotaAdmin(sid, {
        isOpen: false,
        capacity: q.capacity,
        bookedSeats: q.bookedSeats,
      }).catch(() => {
        autoClosingRef.current[sid] = false;
      });
    });
  }, [authReady, user, permissionDenied, quotas]);

  useEffect(() => {
    if (!sheetsToken || !user || permissionDenied) return;

    let cancelled = false;
    setLoadingSheet(true);
    readSheetPreview(sheetsToken)
      .then((preview) => {
        if (!cancelled) {
          setSheetPreview(preview);
          setSheetStatusMsg(null);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setSheetPreview(null);
        setSheetStatusMsg({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Gagal membaca metadata Google Sheet.',
          consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
          consoleLabel:
            err instanceof SheetsApiDisabledError
              ? 'Aktifkan Google Sheets API di Google Cloud Console'
              : undefined,
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingSheet(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sheetsToken, user, permissionDenied]);

  useEffect(() => {
    if (!authReady || !user || permissionDenied) return;

    let cancelled = false;
    const pollStatus = async () => {
      try {
        const [status, rawRows] = await Promise.all([
          getServerSheetSyncStatus(),
          fetchServerRawSheetRows().catch(() => null),
        ]);
        if (!cancelled) {
          setServerSheetSync(status);
          setServerSyncSupported(true);
          if (rawRows && rawRows.length > 0) {
            setServerSheetRows(rawRows);
          }
        }
      } catch (err) {
        if (err instanceof SheetServerUnavailableError) {
          if (!cancelled) setServerSyncSupported(false);
          if (sheetsToken && !loadingRecords) {
            try {
              const preview = await readSheetPreview(sheetsToken);
              if (!cancelled) {
                setSheetPreview(preview);
                await importNewRowsFromSheetValues(preview.rows, recordsRef.current);
              }
            } catch {
              // Ignore silent background fallback errors
            }
          }
        }
      }
    };

    void pollStatus();
    const timer = window.setInterval(() => {
      void pollStatus();
    }, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authReady, user, permissionDenied, sheetsToken, loadingRecords]);

  useEffect(() => {
    const activeRows = sheetPreview?.rows ?? serverSheetRows;
    if (loadingRecords || !activeRows || activeRows.length === 0) {
      setMissingForSheet(null);
      return;
    }

    let cancelled = false;
    findRecordsMissingFromSheet(records, activeRows)
      .then((missing) => {
        if (!cancelled) {
          setMissingForSheet(missing);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMissingForSheet(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [records, loadingRecords, sheetPreview, serverSheetRows]);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setSheetStatusMsg(null);

    if (!portalPassword.trim()) {
      setAuthError({ message: 'Silakan masukkan password panitia terlebih dahulu.' });
      return;
    }

    setSigningIn(true);
    try {
      await signInAdminWithPassword(portalPassword);
      setPortalPassword('');
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, 'optimal-disk-f0w9t'));
    } finally {
      setSigningIn(false);
    }
  };

  const handleConnectWorkspace = async (rethrowOnError = false): Promise<string | null> => {
    setSheetStatusMsg(null);
    try {
      const res = await signInWithGoogleWorkspace();
      if (!res.accessToken) {
        const msg =
          'Izin akses Google Workspace tidak diberikan. Pastikan Anda mencentang izin Google Sheets / Gmail saat masuk.';
        setSheetStatusMsg({ type: 'error', text: msg });
        if (rethrowOnError) throw new Error(msg);
        return null;
      }
      setSheetsToken(res.accessToken);
      setWorkspaceEmail(res.email);
      return res.accessToken;
    } catch (err) {
      const formatted = formatFirebaseAuthError(err, workspaceOAuthConfig.projectId);
      setSheetStatusMsg({
        type: 'error',
        text: formatted.message,
        consoleUrl: formatted.consoleUrl,
        consoleLabel: formatted.consoleLabel,
      });
      if (rethrowOnError) {
        throw new Error(formatted.message);
      }
      return null;
    }
  };

  const handleSignOut = async () => {
    setShowQrScanner(false);
    setQrPreviewRecord(null);
    setEditingRecord(null);
    setEditSuccessMsg(null);
    setShowDuplicateCleanup(false);
    setEmailQrTargets(null);
    setWaQrTargets(null);
    await signOutAdmin();
    setSheetsToken(null);
    setWorkspaceEmail(null);
    setSheetPreview(null);
    setSheetStatusMsg(null);
  };

  const handleRefreshSheetPreview = async () => {
    if (!sheetsToken) return;
    setLoadingSheet(true);
    setSheetStatusMsg(null);
    try {
      const preview = await readSheetPreview(sheetsToken);
      setSheetPreview(preview);
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearCachedAccessToken();
        setSheetsToken(null);
        setSheetStatusMsg({
          type: 'error',
          text: 'Sesi Google Sheets berakhir. Silakan klik "Sign in with Google" untuk menyambungkan kembali.',
        });
      } else {
        setSheetStatusMsg({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal memuat isi Google Sheet.',
          consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
          consoleLabel:
            err instanceof SheetsApiDisabledError
              ? 'Aktifkan Google Sheets API di Google Cloud Console'
              : undefined,
        });
      }
    } finally {
      setLoadingSheet(false);
    }
  };

  const handleConfirmSyncToSheets = async () => {
    if (!sheetsToken) return;
    setSyncingSheet(true);
    setSheetStatusMsg(null);
    try {
      const result = await appendMissingRegistrationsToGoogleSheet(sheetsToken, records);
      const updatedPreview = await readSheetPreview(sheetsToken);
      setSheetPreview(updatedPreview);
      setServerSheetRows(updatedPreview.rows);
      setShowSyncConfirm(false);
      setSheetStatusMsg({
        type: 'success',
        text:
          result.appendedCount > 0
            ? `Berhasil menambahkan ${result.appendedCount} pendaftar baru ke baris bawah "${result.meta.title}" (tab ${result.meta.firstSheetTitle}) tanpa mengganti data yang sudah ada.`
            : `Semua data dari link web sudah ada di "${result.meta.title}" (${result.totalExistingRows} baris), tidak ada baris baru yang perlu ditambahkan.`,
      });
    } catch (err) {
      setShowSyncConfirm(false);
      if (err instanceof SheetsAuthError) {
        clearCachedAccessToken();
        setSheetsToken(null);
        setSheetStatusMsg({
          type: 'error',
          text: 'Izin akses Google Sheets habis atau tidak mencukupi. Silakan klik "Sign in with Google" kembali.',
        });
      } else {
        setSheetStatusMsg({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal menambahkan data baru ke Google Sheet.',
          consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
          consoleLabel:
            err instanceof SheetsApiDisabledError
              ? 'Aktifkan Google Sheets API di Google Cloud Console'
              : undefined,
        });
      }
    } finally {
      setSyncingSheet(false);
    }
  };

  const handlePullFromGoogleSheet = async () => {
    setPullingSheet(true);
    setSheetStatusMsg(null);
    try {
      const snapshot = await triggerServerSheetSyncNow();
      setServerSheetSync(snapshot);
      setServerSyncSupported(true);
      const rawRows = await fetchServerRawSheetRows().catch(() => null);
      if (rawRows && rawRows.length > 0) {
        setServerSheetRows(rawRows);
      }
      if (snapshot.lastError) {
        setSheetStatusMsg({
          type: 'error',
          text: snapshot.lastError,
        });
      } else {
        setSheetStatusMsg({
          type: 'success',
          text:
            snapshot.lastImportedCount > 0
              ? `Berhasil menarik ${snapshot.lastImportedCount} pendaftar baru dari Google Sheet (${snapshot.totalSheetRows} total baris di Sheet).`
              : `Data dari Sheet sudah terbaru (${snapshot.totalSheetRows} baris di Google Sheet, semua sudah masuk ke link).`,
        });
      }
    } catch (err) {
      if (err instanceof SheetServerUnavailableError) {
        setServerSyncSupported(false);
        if (!sheetsToken) {
          setSheetStatusMsg({
            type: 'error',
            text: 'Untuk menarik data dari Google Sheet di host statis, klik "Sign in with Google" terlebih dahulu lalu klik "Tarik Data dari Sheet".',
          });
        } else {
          try {
            const preview = await readSheetPreview(sheetsToken);
            setSheetPreview(preview);
            const result = await importNewRowsFromSheetValues(preview.rows, records);
            setSheetStatusMsg({
              type: 'success',
              text:
                result.importedCount > 0
                  ? `Berhasil menarik ${result.importedCount} pendaftar baru dari Google Sheet (${result.totalSheetRows} total baris).`
                  : `Data sudah sinkron (${result.totalSheetRows} baris di Google Sheet, belum ada data baru).`,
            });
          } catch (fallbackErr) {
            setSheetStatusMsg({
              type: 'error',
              text:
                fallbackErr instanceof Error
                  ? fallbackErr.message
                  : 'Gagal menarik data dari Google Sheet.',
            });
          }
        }
      } else {
        setSheetStatusMsg({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal menarik data dari Google Sheet.',
        });
      }
    } finally {
      setPullingSheet(false);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (serviceFilter !== 'all' && rec.serviceId !== serviceFilter) return false;
      if (!q) return true;
      return (
        rec.fullName.toLowerCase().includes(q) ||
        (hasRealEmail(rec.email) && rec.email.toLowerCase().includes(q)) ||
        (hasRealPhone(rec.phone) && rec.phone.toLowerCase().includes(q)) ||
        rec.ticketCode.toLowerCase().includes(q) ||
        rec.companions.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [records, searchQuery, serviceFilter]);

  const waEligibleTargets = useMemo(
    () => filteredRecords.filter((rec) => hasRealPhone(rec.phone)),
    [filteredRecords]
  );

  const emailEligibleTargets = useMemo(
    () => filteredRecords.filter((rec) => hasRealEmail(rec.email)),
    [filteredRecords]
  );

  const stats = useMemo(() => {
    let pagiSeats = 0;
    let soreSeats = 0;
    let checkedInSeats = 0;
    let checkedInPagiCount = 0;
    let checkedInSoreCount = 0;
    for (const r of records) {
      if (r.serviceId === 'pagi') pagiSeats += r.seatCount;
      else soreSeats += r.seatCount;
      if (r.checkedIn) {
        checkedInSeats += r.seatCount;
        if (r.serviceId === 'pagi') checkedInPagiCount += 1;
        else checkedInSoreCount += 1;
      }
    }
    return {
      totalRegistrations: records.length,
      totalSeats: pagiSeats + soreSeats,
      pagiSeats,
      soreSeats,
      checkedInSeats,
      checkedInPagiCount,
      checkedInSoreCount,
    };
  }, [records]);

  const checkedInRecords = useMemo(
    () => records.filter((r) => r.checkedIn),
    [records]
  );

  const exactDuplicateClusters = useMemo(
    () => findExactDuplicateClusters(records),
    [records]
  );

  const defaultDuplicateDeleteCount = useMemo(
    () => getDefaultSelectedDuplicateHashes(exactDuplicateClusters).length,
    [exactDuplicateClusters]
  );

  const pagiCheckInTabName = useMemo(() => {
    const titles = sheetPreview?.meta.sheetTitles ?? [];
    return resolveCheckInTabTitle(titles, 'pagi') || defaultCheckInTabTitle('pagi');
  }, [sheetPreview]);

  const soreCheckInTabName = useMemo(() => {
    const titles = sheetPreview?.meta.sheetTitles ?? [];
    return resolveCheckInTabTitle(titles, 'sore') || defaultCheckInTabTitle('sore');
  }, [sheetPreview]);

  const handleExportCsv = () => {
    const csv = buildRegistrationCsv(filteredRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pendaftaran-natal-jki-maranatha-${serviceFilter}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const syncSingleCheckInToSheet = async (
    updatedRecord: RegistrationRecord
  ): Promise<QrSheetSyncFeedback> => {
    if (!sheetsToken) {
      return { status: 'no_token' };
    }
    try {
      const res = await syncCheckInRecordsToSessionTabs(sheetsToken, [updatedRecord]);
      const targetTab =
        updatedRecord.serviceId === 'pagi'
          ? res.pagiTabTitle || defaultCheckInTabTitle('pagi')
          : res.soreTabTitle || defaultCheckInTabTitle('sore');
      setSheetStatusMsg({
        type: 'success',
        text: updatedRecord.checkedIn
          ? `Check-in "${updatedRecord.fullName}" berhasil dicatat ke tab "${targetTab}".`
          : `Status check-in "${updatedRecord.fullName}" diperbarui pada tab "${targetTab}".`,
      });
      return { status: 'synced', tabTitle: targetTab };
    } catch (err) {
      if (err instanceof SheetsAuthError) {
        clearCachedAccessToken();
        setSheetsToken(null);
        const msg =
          'Sesi Google Sheets berakhir. Silakan masuk ulang dengan Google untuk memperbarui tab Check-In Pagi / Sore.';
        setSheetStatusMsg({ type: 'error', text: msg });
        return { status: 'error', message: msg };
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menyinkronkan check-in ke tab Google Sheet.';
      setSheetStatusMsg({
        type: 'error',
        text: msg,
        consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
        consoleLabel:
          err instanceof SheetsApiDisabledError
            ? 'Aktifkan Google Sheets API di Google Cloud Console'
            : undefined,
      });
      return { status: 'error', message: msg };
    }
  };

  const handleConfirmSyncCheckInToSheets = async () => {
    if (!sheetsToken) return;
    setSyncingCheckInSheet(true);
    setSheetStatusMsg(null);
    try {
      const res = await syncCheckInRecordsToSessionTabs(sheetsToken, checkedInRecords);
      setShowCheckInSyncConfirm(false);
      const pagiTotal = res.pagiUpdated + res.pagiInserted;
      const soreTotal = res.soreUpdated + res.soreInserted;
      const pagiLabel = res.pagiTabTitle || defaultCheckInTabTitle('pagi');
      const soreLabel = res.soreTabTitle || defaultCheckInTabTitle('sore');

      if (pagiTotal + soreTotal === 0) {
        setSheetStatusMsg({
          type: 'success',
          text: `Semua peserta yang sudah check-in (${checkedInRecords.length} pendaftar) sudah tercatat di tab "${pagiLabel}" dan "${soreLabel}".`,
        });
      } else {
        setSheetStatusMsg({
          type: 'success',
          text: `Berhasil menyinkronkan check-in ke Sheet: ${pagiTotal} pendaftar ke "${pagiLabel}" dan ${soreTotal} pendaftar ke "${soreLabel}".`,
        });
      }
    } catch (err) {
      setShowCheckInSyncConfirm(false);
      if (err instanceof SheetsAuthError) {
        clearCachedAccessToken();
        setSheetsToken(null);
        setSheetStatusMsg({
          type: 'error',
          text: 'Izin akses Google Sheets habis atau tidak mencukupi. Silakan klik "Sign in with Google" kembali.',
        });
      } else {
        setSheetStatusMsg({
          type: 'error',
          text: err instanceof Error ? err.message : 'Gagal menyinkronkan check-in ke Google Sheet.',
          consoleUrl: err instanceof SheetsApiDisabledError ? err.activationUrl : undefined,
          consoleLabel:
            err instanceof SheetsApiDisabledError
              ? 'Aktifkan Google Sheets API di Google Cloud Console'
              : undefined,
        });
      }
    } finally {
      setSyncingCheckInSheet(false);
    }
  };

  const handleToggleCheckIn = async (rec: RegistrationRecord) => {
    const nextCheckedIn = !rec.checkedIn;
    setBusyId(rec.emailHash);
    try {
      await toggleRegistrationCheckIn(rec.emailHash, nextCheckedIn);
      if (sheetsToken) {
        await syncSingleCheckInToSheet({ ...rec, checkedIn: nextCheckedIn });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setBusyId(target.emailHash);
    setDeleteErrorMsg(null);
    let sheetSummary = '';

    try {
      if (sheetsToken) {
        try {
          const sheetRes = await deleteRecordsFromGoogleSheet(sheetsToken, [target]);
          const totalDeleted = sheetRes.deletedMainRows + sheetRes.deletedCheckInRows;
          sheetSummary =
            totalDeleted > 0
              ? ' serta barisnya di Google Sheet ikut dihapus'
              : ' (barisnya tidak ditemukan lagi di Google Sheet)';
        } catch (err) {
          if (err instanceof SheetsAuthError) {
            clearCachedAccessToken();
            setSheetsToken(null);
            setWorkspaceEmail(null);
            setDeleteErrorMsg(
              'Sesi Google Sheet berakhir atau izin belum mencukupi. Klik "Sambungkan Google Sheet" di bawah lalu coba hapus lagi (data belum dihapus).'
            );
          } else {
            setDeleteErrorMsg(
              err instanceof Error
                ? `${err.message} (Penghapusan dibatalkan agar data tidak muncul lagi dari Sheet.)`
                : 'Gagal menghapus baris di Google Sheet. Penghapusan dibatalkan.'
            );
          }
          return;
        }
      }

      const targetContentKey = normalizeSheetContentKey(
        target.serviceId,
        target.fullName,
        target.phone
      );
      const hasRemainingMatch = recordsRef.current.some(
        (rec) =>
          rec.emailHash !== target.emailHash &&
          normalizeSheetContentKey(rec.serviceId, rec.fullName, rec.phone) === targetContentKey
      );
      const writtenTombstoneHashes = await deleteRegistrationAndReleaseSeats(target, {
        suppressContentKey: !hasRemainingMatch,
      });
      await markDeletedRecordsOnServer(writtenTombstoneHashes);
      setPendingDelete(null);
      setDeleteErrorMsg(null);
      setEditSuccessMsg(
        `Data "${target.fullName}" berhasil dihapus${sheetSummary} dan ${target.seatCount} kursi dikembalikan ke kuota.`
      );
      if (sheetsToken) {
        void handleRefreshSheetPreview();
      }
    } catch (err) {
      setDeleteErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus data pendaftar dari database.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSessionOpen = async (serviceId: ServiceId) => {
    const q = quotas[serviceId];
    const { isFull } = calculateQuotaSummary(q);
    if (isFull && !q.isOpen) {
      return;
    }
    const nextIsOpen = isFull ? false : !q.isOpen;
    setBusyId(`quota-${serviceId}`);
    try {
      await updateServiceQuotaAdmin(serviceId, {
        isOpen: nextIsOpen,
        capacity: q.capacity,
        bookedSeats: q.bookedSeats,
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!authReady) {
    return (
      <section className="max-w-4xl mx-auto px-5 sm:px-8 py-20 text-center text-sm text-[#78716C]">
        Memeriksa sesi autentikasi panitia...
      </section>
    );
  }

  if (!user) {
    return (
      <section className="max-w-lg mx-auto px-5 sm:px-8 py-20">
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-8">
          <div className="text-center mb-6">
            <div className="w-12 h-12 rounded-full bg-[#F3EFE8] text-[#14362A] inline-flex items-center justify-center mb-4">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="font-serif text-2xl font-semibold text-[#14362A] mb-2">
              Portal Panitia Ibadah Natal
            </h1>
            <p className="text-sm text-[#57534E] leading-relaxed">
              Masukkan password khusus panitia untuk melihat daftar jemaat terdaftar, melakukan check-in usher, dan mengunduh atau menyinkronkan data ke{' '}
              <strong className="text-[#1C1917]">{GOOGLE_SHEET_CONFIG.spreadsheetTitle}</strong>.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="text-left text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3.5 mb-5 space-y-2"
            >
              <p className="leading-relaxed">{authError.message}</p>
              {authError.consoleUrl && (
                <a
                  href={authError.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-4 hover:text-[#7F1D1D]"
                >
                  <span>{authError.consoleLabel || 'Buka Firebase Console'}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </a>
              )}
            </div>
          )}

          <form onSubmit={handlePasswordSignIn} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="admin-portal-password"
                className="block text-sm font-semibold text-[#1C1917] mb-1.5"
              >
                Password Panitia
              </label>
              <div className="relative">
                <input
                  id="admin-portal-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={portalPassword}
                  onChange={(e) => {
                    setPortalPassword(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  placeholder="Masukkan password panitia"
                  className="w-full pl-4 pr-11 py-3 text-sm rounded-lg border border-[#D6CEBE] bg-white text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#14362A] focus:ring-2 focus:ring-[#14362A]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#78716C] hover:text-[#14362A] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-60"
            >
              {signingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Memeriksa Password...</span>
                </>
              ) : (
                <span>Masuk Portal Panitia</span>
              )}
            </button>
          </form>

          <p className="mt-5 text-center text-xs text-[#78716C]">
            Data jemaat terlindungi dan tidak dapat diakses oleh publik.
          </p>
        </div>
      </section>
    );
  }

  if (permissionDenied) {
    return (
      <section className="max-w-lg mx-auto px-5 sm:px-8 py-20">
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-8 text-center">
          <h1 className="font-serif text-2xl font-semibold text-[#991B1B] mb-2">
            Akses Terbatas Panitia
          </h1>
          <p className="text-sm text-[#57534E] leading-relaxed mb-6">
            Sesi aktif saat ini ({user.email || 'tidak diketahui'}) tidak memiliki izin akses panitia ({COMMITTEE_PORTAL_EMAIL} atau {ADMIN_BOOTSTRAP_EMAILS.join(' / ')}). Silakan keluar dan masuk kembali dengan password panitia.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#1C1917] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] cursor-pointer"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Keluar & Masuk Ulang</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-6xl mx-auto px-5 sm:px-8 py-12">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[#E6DFD3] mb-8">
        <div>
          <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-1">
            Portal Panitia · {user.email === COMMITTEE_PORTAL_EMAIL ? 'Akses Panitia' : user.email} · {stats.checkedInSeats} kursi hadir
          </p>
          <h1 className="font-serif text-3xl font-semibold text-[#14362A]">
            Data Pendaftaran Ibadah Natal
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            data-testid="open-qr-scanner-btn"
            onClick={() => setShowQrScanner(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#785927] rounded-lg hover:bg-[#5E451E] transition-colors cursor-pointer whitespace-nowrap"
          >
            <QrCode className="w-4 h-4" aria-hidden="true" />
            <span>Scan QR Check-In</span>
          </button>

          <a
            href={GOOGLE_SHEET_CONFIG.spreadsheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#14362A] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
            <span>Buka Google Sheet</span>
          </a>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRecords.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Unduh CSV ({filteredRecords.length})</span>
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </div>

      {/* Google Workspace Integration Panel (Sheet & Gmail QR Dispatch) */}
      <div className="bg-white border border-[#E6DFD3] rounded-xl p-6 mb-8">
        <div className="flex flex-col gap-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-[#14362A]">
              <FileSpreadsheet className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 className="font-serif text-xl font-semibold">
                Google Sheet &amp; Kirim QR via Email · {sheetPreview?.meta.title || GOOGLE_SHEET_CONFIG.spreadsheetTitle}
              </h2>
            </div>
            <p className="text-sm text-[#57534E] leading-relaxed max-w-3xl">
              Tarik semua data dari Google Sheet atau tambahkan pendaftar baru dari link web tanpa mengganti isi Sheet, kirim E-Tiket QR via Gmail (<strong className="text-[#1C1917]">{CHURCH_WORKSPACE_EMAILS.join(' / ')}</strong>), atau lewat <strong className="text-[#1C1917]">Bot WhatsApp</strong> gratis.
            </p>
            {workspaceEmail && (
              <p className="text-xs text-[#14362A] font-medium">
                Akun Google terhubung: <strong className="text-[#1C1917]">{workspaceEmail}</strong>
              </p>
            )}
            {serverSyncSupported && serverSheetSync && (
              <p className="text-xs text-[#14362A] tabular-nums">
                Auto-update dari Google Sheet aktif (tiap {serverSheetSync.autoSyncIntervalSeconds} dtk) ·{' '}
                <strong className="text-[#1C1917]">{serverSheetSync.totalSheetRows} baris</strong> di Sheet
                {serverSheetSync.lastSyncAtMs
                  ? ` · Terakhir dicek ${new Date(serverSheetSync.lastSyncAtMs).toLocaleTimeString('id-ID')}`
                  : ''}
                {serverSheetSync.totalImportedSinceStart > 0
                  ? ` · +${serverSheetSync.totalImportedSinceStart} baru masuk`
                  : ''}
              </p>
            )}
            {missingForSheet !== null && (
              <div className="text-xs tabular-nums space-y-1" data-testid="sheet-append-summary">
                {missingForSheet.length > 0 ? (
                  <>
                    <p className="text-[#92400E] font-medium">
                      Ada <strong className="text-[#1C1917]">{missingForSheet.length} pendaftar terbaru</strong> dari link ini yang belum masuk ke Google Sheet ({missingForSheet.map((m) => m.fullName).join(', ')}).
                    </p>
                    {!sheetsToken && (
                      <p className="text-[#78716C]">
                        Klik <strong className="text-[#1C1917]">Sign in with Google (+{missingForSheet.length} ke Sheet)</strong> dengan akun Editor Sheet untuk menambahkan {missingForSheet.length} baris ini ke paling bawah Sheet tanpa mengganti data lama.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-[#15803D] font-medium">
                    Semua pendaftar dari link web sudah tercatat di Google Sheet.
                  </p>
                )}
              </div>
            )}
            {sheetPreview && (
              <p className="text-xs text-[#78716C] tabular-nums">
                Tab aktif: <strong className="text-[#1C1917]">{sheetPreview.meta.firstSheetTitle}</strong> ({sheetPreview.existingRowCount} pendaftar) ·{' '}
                Check-In: <strong className="text-[#1C1917]">{pagiCheckInTabName}</strong> ({stats.checkedInPagiCount} hadir) &amp;{' '}
                <strong className="text-[#1C1917]">{soreCheckInTabName}</strong> ({stats.checkedInSoreCount} hadir)
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              data-testid="pull-sheet-now-btn"
              disabled={pullingSheet || loadingRecords}
              onClick={() => void handlePullFromGoogleSheet()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#14362A] bg-[#FAF8F4] border border-[#14362A] rounded-lg hover:bg-[#ECE7DE] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <DownloadCloud
                className={`w-4 h-4 ${pullingSheet ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>{pullingSheet ? 'Menarik Data...' : 'Tarik Data dari Sheet'}</span>
            </button>

            <button
              type="button"
              data-testid="open-wa-qr-btn"
              disabled={waEligibleTargets.length === 0 || loadingRecords}
              onClick={() => setWaQrTargets(waEligibleTargets)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#15803D] rounded-lg hover:bg-[#166534] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              <span>Kirim QR ke WA ({waEligibleTargets.length})</span>
            </button>

            <button
              type="button"
              data-testid="open-email-qr-btn"
              disabled={emailEligibleTargets.length === 0 || loadingRecords}
              onClick={() => setEmailQrTargets(emailEligibleTargets)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Mail className="w-4 h-4" aria-hidden="true" />
              <span>Kirim QR ke Email ({emailEligibleTargets.length})</span>
            </button>

            <button
              type="button"
              data-testid="open-duplicate-cleanup-btn"
              disabled={loadingRecords || exactDuplicateClusters.length === 0}
              onClick={() => {
                setEditSuccessMsg(null);
                setShowDuplicateCleanup(true);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                exactDuplicateClusters.length > 0
                  ? 'text-[#991B1B] bg-[#FEF2F2] border-[#FECACA] hover:bg-[#FEE2E2]'
                  : 'text-[#57534E] bg-white border-[#D6CEBE]'
              }`}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>
                {exactDuplicateClusters.length === 0
                  ? 'Nama 100% Sama (0)'
                  : `Bersihkan Nama 100% Sama (${defaultDuplicateDeleteCount > 0 ? defaultDuplicateDeleteCount : exactDuplicateClusters.length})`}
              </span>
            </button>

            {!sheetsToken ? (
              <div className="w-full sm:w-auto min-w-[230px]">
                <GoogleSignInButton
                  label={
                    missingForSheet && missingForSheet.length > 0
                      ? `Sign in with Google (+${missingForSheet.length} ke Sheet)`
                      : 'Sign in with Google'
                  }
                  onClick={() => void handleConnectWorkspace()}
                />
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={loadingSheet || syncingSheet || syncingCheckInSheet}
                  onClick={handleRefreshSheetPreview}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#1C1917] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${loadingSheet ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Muat Status Sheet</span>
                </button>
                <button
                  type="button"
                  data-testid="append-sheet-btn"
                  disabled={syncingSheet || loadingRecords || (missingForSheet !== null && missingForSheet.length === 0)}
                  onClick={() => setShowSyncConfirm(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#785927] rounded-lg hover:bg-[#5E451E] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {missingForSheet === null
                      ? 'Tambahkan Baru ke Sheet'
                      : missingForSheet.length === 0
                        ? 'Sheet Sudah Terbaru (0)'
                        : `Tambahkan ke Sheet (+${missingForSheet.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="sync-checkin-sheet-btn"
                  disabled={syncingCheckInSheet || loadingRecords || checkedInRecords.length === 0}
                  onClick={() => setShowCheckInSyncConfirm(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#14362A] bg-[#FAF8F4] border border-[#785927] rounded-lg hover:bg-[#ECE7DE] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#785927]" aria-hidden="true" />
                  <span>Bagikan Check-In ({checkedInRecords.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleConnectWorkspace()}
                  className="px-3.5 py-2.5 text-xs font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] hover:text-[#1C1917] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Ganti Akun
                </button>
              </>
            )}
          </div>
        </div>

        {sheetStatusMsg && (
          <div
            role="status"
            className={`mt-4 p-3.5 rounded-lg border text-sm flex items-start gap-2.5 ${
              sheetStatusMsg.type === 'success'
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            {sheetStatusMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1.5">
              <p>{sheetStatusMsg.text}</p>
              {sheetStatusMsg.consoleUrl && (
                <a
                  href={sheetStatusMsg.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold underline underline-offset-4 hover:text-[#7F1D1D]"
                >
                  <span>{sheetStatusMsg.consoleLabel || 'Buka Pengaturan di Console'}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-5">
          <p className="text-xs text-[#78716C] mb-1">Total Pendaftar (Email Unik)</p>
          <p className="font-mono text-2xl font-semibold text-[#14362A] tabular-nums">
            {stats.totalRegistrations}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-5">
          <p className="text-xs text-[#78716C] mb-1">Total Kursi Terpesan</p>
          <p className="font-mono text-2xl font-semibold text-[#14362A] tabular-nums">
            {stats.totalSeats}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-5">
          <p className="text-xs text-[#78716C] mb-1">Sesi Pagi (08.00 WIB)</p>
          <p className="font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
            {quotas.pagi.bookedSeats} / {quotas.pagi.capacity}
          </p>
        </div>
        <div className="bg-white border border-[#E6DFD3] rounded-xl p-5">
          <p className="text-xs text-[#78716C] mb-1">Sesi Sore (17.00 WIB)</p>
          <p className="font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
            {quotas.sore.bookedSeats} / {quotas.sore.capacity}
          </p>
        </div>
      </div>

      {/* Session Open/Close Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        {SERVICE_LIST.map((srv) => {
          const q = quotas[srv.id];
          const { isFull } = calculateQuotaSummary(q);
          return (
            <div
              key={srv.id}
              data-testid={`admin-session-control-${srv.id}`}
              className="bg-[#F3EFE8]/70 border border-[#E6DFD3] rounded-xl p-4 flex items-center justify-between gap-4"
            >
              <div>
                <p className="text-sm font-semibold text-[#1C1917]">{srv.shortLabel}</p>
                <p className="text-xs text-[#57534E] tabular-nums">
                  Status:{' '}
                  <strong className={isFull || !q.isOpen ? 'text-[#991B1B]' : 'text-[#14362A]'}>
                    {isFull
                      ? 'Ditutup Otomatis (Kuota Penuh)'
                      : q.isOpen
                        ? 'Dibuka'
                        : 'Ditutup'}
                  </strong>{' '}
                  · Terisi {q.bookedSeats}/{q.capacity} kursi
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === `quota-${srv.id}` || isFull}
                onClick={() => handleToggleSessionOpen(srv.id)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border bg-white border-[#D6CEBE] text-[#14362A] hover:border-[#14362A] cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isFull
                  ? 'Kuota Penuh (Ditutup)'
                  : q.isOpen
                    ? 'Tutup Sesi'
                    : 'Buka Sesi'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 mb-5">
        <div className="flex items-center gap-1 p-1 bg-[#ECE7DE] rounded-lg self-start">
          {(['all', 'pagi', 'sore'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setServiceFilter(tab)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                serviceFilter === tab
                  ? 'bg-white text-[#14362A] shadow-xs'
                  : 'text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {tab === 'all' ? 'Semua Sesi' : tab === 'pagi' ? 'Sesi Pagi' : 'Sesi Sore'}
            </button>
          ))}
        </div>

        <div className="relative sm:w-80">
          <Search
            className="w-4 h-4 text-[#78716C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, email, tiket, atau pendamping..."
            aria-label="Cari pendaftar"
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-[#D6CEBE] rounded-lg focus:outline-none focus:border-[#14362A]"
          />
        </div>
      </div>

      {editSuccessMsg && (
        <div
          role="status"
          className="mb-5 p-3.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-sm text-[#14532D] flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{editSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setEditSuccessMsg(null)}
            className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Registrations Table */}
      <div className="bg-white border border-[#E6DFD3] rounded-xl overflow-hidden">
        {loadingRecords ? (
          <div className="p-10 text-center text-sm text-[#78716C]">Memuat data pendaftar...</div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#78716C]">
            Belum ada pendaftar yang sesuai dengan filter ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E6DFD3] bg-[#FAF8F4] text-xs font-semibold text-[#57534E]">
                  <th className="py-3.5 px-4">Tiket</th>
                  <th className="py-3.5 px-4">Pendaftar & Kontak</th>
                  <th className="py-3.5 px-4">Sesi</th>
                  <th className="py-3.5 px-4 text-right">Kursi</th>
                  <th className="py-3.5 px-4">Anggota Rombongan</th>
                  <th className="py-3.5 px-4 text-right">Aksi Usher</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE7DE]">
                {filteredRecords.map((rec) => (
                  <tr key={rec.emailHash} className="hover:bg-[#FAF8F4]/60">
                    <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#14362A] whitespace-nowrap">
                      {rec.ticketCode}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#1C1917]">{rec.fullName}</p>
                      <p className="text-xs text-[#57534E]">
                        {hasRealEmail(rec.email) ? rec.email : 'Tanpa email'} ·{' '}
                        {hasRealPhone(rec.phone) ? rec.phone : 'Tanpa WA'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-[#1C1917] whitespace-nowrap">
                      {SERVICES[rec.serviceId].shortLabel}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums">
                      {rec.seatCount}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#44403C] max-w-xs">
                      {rec.companions.length > 0 ? rec.companions.join(', ') : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === rec.emailHash}
                          onClick={() => handleToggleCheckIn(rec)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                            rec.checkedIn
                              ? 'bg-[#14362A] text-white border-[#14362A]'
                              : 'bg-white text-[#1C1917] border-[#D6CEBE] hover:border-[#14362A]'
                          }`}
                        >
                          {rec.checkedIn ? (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Circle className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{rec.checkedIn ? 'Hadir' : 'Check-In'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={!hasRealPhone(rec.phone)}
                          onClick={() => setWaQrTargets([rec])}
                          aria-label={`Kirim QR via WhatsApp ke ${rec.fullName}`}
                          title={
                            !hasRealPhone(rec.phone)
                              ? 'Pendaftar ini tidak mencantumkan nomor WhatsApp'
                              : sentWaHashes[rec.emailHash]
                                ? 'QR WhatsApp sudah dikirim (klik untuk kirim ulang)'
                                : 'Kirim E-Tiket QR via Bot WhatsApp'
                          }
                          className={`p-1.5 rounded-lg border transition-colors ${
                            !hasRealPhone(rec.phone)
                              ? 'border-[#ECE7DE] text-[#A8A29E] opacity-50 cursor-not-allowed'
                              : sentWaHashes[rec.emailHash]
                                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] cursor-pointer'
                                : 'border-[#E6DFD3] text-[#15803D] hover:border-[#15803D] cursor-pointer'
                          }`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={!hasRealEmail(rec.email)}
                          onClick={() => setEmailQrTargets([rec])}
                          aria-label={`Kirim QR via email ke ${rec.fullName}`}
                          title={
                            !hasRealEmail(rec.email)
                              ? 'Pendaftar ini tidak mencantumkan alamat email'
                              : sentEmailHashes[rec.emailHash]
                                ? 'Email QR sudah dikirim (klik untuk kirim ulang)'
                                : 'Kirim E-Tiket QR via Email'
                          }
                          className={`p-1.5 rounded-lg border transition-colors ${
                            !hasRealEmail(rec.email)
                              ? 'border-[#ECE7DE] text-[#A8A29E] opacity-50 cursor-not-allowed'
                              : sentEmailHashes[rec.emailHash]
                                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D] cursor-pointer'
                                : 'border-[#E6DFD3] text-[#14362A] hover:border-[#14362A] cursor-pointer'
                          }`}
                        >
                          <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setQrPreviewRecord(rec)}
                          aria-label={`Lihat QR Tiket ${rec.fullName}`}
                          title="Lihat QR Tiket"
                          className="p-1.5 rounded-lg border border-[#E6DFD3] text-[#14362A] hover:border-[#14362A] cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={busyId === rec.emailHash}
                          onClick={() => {
                            setEditSuccessMsg(null);
                            setEditingRecord(rec);
                          }}
                          aria-label={`Edit pendaftaran ${rec.fullName}`}
                          title="Edit Data Peserta"
                          className="p-1.5 rounded-lg border border-[#E6DFD3] text-[#785927] hover:border-[#785927] hover:bg-[#FAF8F4] cursor-pointer disabled:opacity-50"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={busyId === rec.emailHash}
                          onClick={() => {
                            setDeleteErrorMsg(null);
                            setPendingDelete(rec);
                          }}
                          aria-label={`Hapus pendaftaran ${rec.fullName}`}
                          title="Hapus Pendaftaran"
                          className="p-1.5 rounded-lg border border-[#E6DFD3] text-[#78716C] hover:text-[#991B1B] hover:border-[#FECACA] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Google Sheets Append-Only Confirmation Modal (Mandatory explicit user confirmation) */}
      {showSyncConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-modal-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-md w-full p-6">
            <h2
              id="sync-modal-title"
              className="font-serif text-xl font-semibold text-[#14362A] mb-2"
            >
              Tambahkan Data Baru ke Google Sheet?
            </h2>
            <p className="text-sm text-[#57534E] leading-relaxed mb-4">
              Tindakan ini hanya akan{' '}
              <strong className="text-[#1C1917]">
                menambahkan {missingForSheet?.length ?? 0} pendaftar baru
              </strong>{' '}
              dari link web ke baris paling bawah pada tab{' '}
              <strong className="text-[#1C1917]">
                {sheetPreview?.meta.firstSheetTitle || 'pertama'}
              </strong>{' '}
              di Google Sheet{' '}
              <strong className="text-[#1C1917]">{GOOGLE_SHEET_CONFIG.spreadsheetTitle}</strong>.{' '}
              <strong className="text-[#15803D]">
                Data lama yang sudah ada di Google Sheet tidak akan dihapus atau diganti.
              </strong>
            </p>
            {missingForSheet && missingForSheet.length > 0 && (
              <ul className="max-h-36 overflow-y-auto text-xs bg-[#FAF8F4] border border-[#ECE7DE] rounded-lg p-3 mb-5 space-y-1 text-[#44403C]">
                {missingForSheet.map((item) => (
                  <li key={item.emailHash} className="truncate">
                    • <strong>{item.fullName}</strong> ({item.seatCount} kursi ·{' '}
                    {item.serviceId === 'pagi' ? 'Pagi' : 'Sore'})
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={syncingSheet}
                onClick={() => setShowSyncConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={syncingSheet}
                onClick={handleConfirmSyncToSheets}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] cursor-pointer disabled:opacity-60"
              >
                {syncingSheet ? 'Menambahkan...' : 'Tambahkan ke Sheet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Google Sheets Check-In Per Session Confirmation Modal */}
      {showCheckInSyncConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-checkin-modal-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-md w-full p-6">
            <h2
              id="sync-checkin-modal-title"
              className="font-serif text-xl font-semibold text-[#14362A] mb-2"
            >
              Bagikan Data Check-In ke Sheet?
            </h2>
            <p className="text-sm text-[#57534E] leading-relaxed mb-4">
              Semua peserta yang sudah check-in akan dimasukkan atau dicentang sesuai sesinya ke Google Sheet{' '}
              <strong className="text-[#1C1917]">{GOOGLE_SHEET_CONFIG.spreadsheetTitle}</strong>:
            </p>
            <ul className="text-xs bg-[#FAF8F4] border border-[#ECE7DE] rounded-lg p-3.5 mb-5 space-y-1.5 text-[#1C1917]">
              <li>
                • Ibadah Pagi: <strong>{stats.checkedInPagiCount} pendaftar</strong> masuk ke tab{' '}
                <strong>{pagiCheckInTabName}</strong>
              </li>
              <li>
                • Ibadah Sore: <strong>{stats.checkedInSoreCount} pendaftar</strong> masuk ke tab{' '}
                <strong>{soreCheckInTabName}</strong>
              </li>
            </ul>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={syncingCheckInSheet}
                onClick={() => setShowCheckInSyncConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={syncingCheckInSheet}
                onClick={() => void handleConfirmSyncCheckInToSheets()}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] cursor-pointer disabled:opacity-60"
              >
                {syncingCheckInSheet ? 'Menyinkronkan...' : 'Ya, Bagikan ke Sheet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6DFD3] rounded-xl max-w-md w-full p-6 space-y-4">
            <div>
              <h2
                id="delete-modal-title"
                className="font-serif text-xl font-semibold text-[#1C1917] mb-2"
              >
                Hapus Data Pendaftaran?
              </h2>
              <p className="text-sm text-[#57534E] leading-relaxed">
                Data milik <strong className="text-[#1C1917]">{pendingDelete.fullName}</strong>
                {hasRealEmail(pendingDelete.email) ? ` (${pendingDelete.email})` : ''} akan dihapus, {pendingDelete.seatCount} kursi akan dikembalikan ke kuota sesi, dan jemaat ini dapat didaftarkan ulang.
              </p>
            </div>

            {sheetsToken ? (
              <div className="text-xs text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg p-3 leading-relaxed">
                Google Sheet tersambung — baris milik <strong>{pendingDelete.fullName}</strong> di Google Sheet juga akan ikut dihapus otomatis supaya tidak muncul lagi saat di-refresh.
              </div>
            ) : (
              <div className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-3 space-y-2 leading-relaxed">
                <p>
                  <strong>Catatan:</strong> Data yang dihapus akan <strong>dikunci permanen</strong> di database agar tidak ditarik ulang otomatis. Sambungkan Google Sheet jika ingin barisnya di Sheet ikut terhapus juga.
                </p>
                <button
                  type="button"
                  disabled={busyId === pendingDelete.emailHash}
                  onClick={() => {
                    setDeleteErrorMsg(null);
                    void handleConnectWorkspace();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] cursor-pointer disabled:opacity-60"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sambungkan Google Sheet</span>
                </button>
              </div>
            )}

            {deleteErrorMsg && (
              <div
                role="alert"
                className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 leading-relaxed"
              >
                {deleteErrorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={busyId === pendingDelete.emailHash}
                onClick={() => {
                  setPendingDelete(null);
                  setDeleteErrorMsg(null);
                }}
                className="px-4 py-2 text-sm font-medium text-[#57534E] bg-white border border-[#D6CEBE] rounded-lg hover:text-[#1C1917] cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyId === pendingDelete.emailHash}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#991B1B] rounded-lg hover:bg-[#7F1D1D] cursor-pointer disabled:opacity-60"
              >
                {busyId === pendingDelete.emailHash
                  ? 'Menghapus...'
                  : sheetsToken
                    ? 'Hapus di Web & Sheet'
                    : 'Hapus di Web Saja'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Portal-Only QR Check-In Scanner Modal */}
      {showQrScanner && (
        <QrCheckInModal
          records={records}
          onSyncCheckInRecord={syncSingleCheckInToSheet}
          onClose={() => setShowQrScanner(false)}
        />
      )}

      {/* Portal-Only Registrant QR Preview Modal */}
      {qrPreviewRecord && (
        <TicketQrModal
          record={qrPreviewRecord}
          onClose={() => setQrPreviewRecord(null)}
        />
      )}

      {/* Portal-Only Email QR Dispatch Modal */}
      {emailQrTargets && (
        <EmailQrModal
          targets={emailQrTargets}
          accessToken={sheetsToken}
          senderEmail={workspaceEmail}
          onConnectGoogle={() => handleConnectWorkspace(true)}
          onTokenInvalidated={() => {
            clearCachedAccessToken();
            setSheetsToken(null);
            setWorkspaceEmail(null);
          }}
          onSentRecord={(emailHash) =>
            setSentEmailHashes((prev) => ({ ...prev, [emailHash]: true }))
          }
          onClose={() => setEmailQrTargets(null)}
        />
      )}

      {/* Portal-Only WhatsApp Bot QR Dispatch Modal */}
      {waQrTargets && (
        <WhatsAppQrModal
          targets={waQrTargets}
          onSentRecord={(emailHash) =>
            setSentWaHashes((prev) => ({ ...prev, [emailHash]: true }))
          }
          onClose={() => setWaQrTargets(null)}
        />
      )}

      {/* Portal-Only Edit Registrant Modal */}
      {editingRecord && (
        <EditRegistrationModal
          record={editingRecord}
          allRecords={records}
          quotas={quotas}
          onSaved={(updated) => {
            setEditingRecord(null);
            setEditSuccessMsg(
              `Data peserta "${updated.fullName}" (${updated.ticketCode}) berhasil diperbarui.`
            );
          }}
          onClose={() => setEditingRecord(null)}
        />
      )}

      {/* Portal-Only 100% Exact Duplicate Name Cleanup Modal */}
      {showDuplicateCleanup && (
        <DuplicateCleanupModal
          records={records}
          sheetsToken={sheetsToken}
          onConnectGoogle={() => handleConnectWorkspace(true)}
          onTokenInvalidated={() => {
            clearCachedAccessToken();
            setSheetsToken(null);
            setWorkspaceEmail(null);
          }}
          onCleanupComplete={(summaryText) => {
            setShowDuplicateCleanup(false);
            setEditSuccessMsg(summaryText);
            if (sheetsToken) {
              void handleRefreshSheetPreview();
            }
          }}
          onClose={() => setShowDuplicateCleanup(false)}
        />
      )}
    </section>
  );
};
