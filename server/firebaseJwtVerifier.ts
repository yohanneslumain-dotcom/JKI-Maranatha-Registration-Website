import crypto from 'node:crypto';
import type { Request } from 'express';

const FIREBASE_PROJECT_ID = 'optimal-disk-f0w9t';
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const COMMITTEE_PORTAL_EMAIL = 'panitia@jkimaranatha.org';
const COMMITTEE_PORTAL_UID = 'Jt3Alsy3RUMA8gw6FbSnhOWrpL82';
const ADMIN_BOOTSTRAP_EMAILS = new Set([
  'yohanneslumain@gmail.com',
  'multimedia.jkimaranatha@gmail.com',
]);

interface CachedCerts {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certsCache: CachedCerts | null = null;

export class AuthVerificationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'AuthVerificationError';
    this.statusCode = statusCode;
  }
}

export interface VerifiedAdminClaims {
  uid: string;
  email: string;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(raw) as T;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 60 ? parsed : 3600;
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsCache && certsCache.expiresAtMs > now) {
    return certsCache.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    if (certsCache) {
      return certsCache.certs;
    }
    throw new AuthVerificationError('Gagal memverifikasi kunci autentikasi Firebase.', 503);
  }

  const certs = (await res.json()) as Record<string, string>;
  const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  certsCache = {
    certs,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return certs;
}

export async function verifyFirebaseAdminToken(idToken: string): Promise<VerifiedAdminClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new AuthVerificationError('Token autentikasi tidak valid.', 401);
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };

  try {
    header = decodeBase64UrlJson(headerSeg);
    payload = decodeBase64UrlJson(payloadSeg);
  } catch {
    throw new AuthVerificationError('Format token autentikasi rusak.', 401);
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new AuthVerificationError('Algoritma token tidak didukung.', 401);
  }

  let certs = await getGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await getGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new AuthVerificationError('Sertifikat tanda tangan token tidak ditemukan.', 401);
  }

  const signatureNormalized = sigSeg.replace(/-/g, '+').replace(/_/g, '/');
  const signaturePadded =
    signatureNormalized + '='.repeat((4 - (signatureNormalized.length % 4)) % 4);
  const signatureBuffer = Buffer.from(signaturePadded, 'base64');
  const signedContent = Buffer.from(`${headerSeg}.${payloadSeg}`, 'utf8');

  const isSignatureValid = crypto.verify('RSA-SHA256', signedContent, pem, signatureBuffer);
  if (!isSignatureValid) {
    throw new AuthVerificationError('Tanda tangan token panitia tidak valid.', 401);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== FIREBASE_ISSUER) {
    throw new AuthVerificationError('Token bukan berasal dari proyek aplikasi ini.', 401);
  }

  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new AuthVerificationError('Identitas pengguna pada token tidak valid.', 401);
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new AuthVerificationError('Sesi login panitia telah berakhir. Silakan masuk ulang.', 401);
  }

  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new AuthVerificationError('Waktu penerbitan token tidak valid.', 401);
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const isCommitteePortal = email === COMMITTEE_PORTAL_EMAIL && payload.sub === COMMITTEE_PORTAL_UID;
  const isBootstrapAdmin = ADMIN_BOOTSTRAP_EMAILS.has(email) && payload.email_verified === true;

  if (!isCommitteePortal && !isBootstrapAdmin) {
    throw new AuthVerificationError(
      'Akun Anda tidak memiliki izin akses panitia untuk mengirim WhatsApp.',
      403
    );
  }

  return {
    uid: payload.sub,
    email,
  };
}

export async function verifyAdminRequest(req: Request): Promise<VerifiedAdminClaims> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AuthVerificationError('Autentikasi panitia diperlukan.', 401);
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    throw new AuthVerificationError('Token autentikasi tidak valid.', 401);
  }
  return verifyFirebaseAdminToken(token);
}
