import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQrTicketMimeMessage, encodeBase64Url } from './gmailService';
import { RegistrationRecord } from '../utils/registrationValidation';

const sampleRecord: RegistrationRecord = {
  emailHash: 'a'.repeat(64),
  email: 'jemaat.test@example.com',
  fullName: 'Budi <script>alert(1)</script> Santoso',
  phone: '081234567890',
  serviceId: 'pagi',
  seatCount: 2,
  companions: ['Ani & Clara'],
  ticketCode: 'MRN-R55WD4',
  checkedIn: false,
  createdAtMs: 1766800000000,
};

test('buildQrTicketMimeMessage produces valid multipart/related MIME with inline QR attachment and escaped HTML', () => {
  const fakePngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const mime = buildQrTicketMimeMessage(sampleRecord, fakePngBase64, 'maranathajki@gmail.com');

  assert.ok(mime.includes('To: <jemaat.test@example.com>'));
  assert.ok(mime.includes('<maranathajki@gmail.com>'));
  assert.ok(mime.includes('Content-Type: multipart/related; boundary="rel_MRN-R55WD4_mrn"'));
  assert.ok(mime.includes('Content-ID: <qr-ticket>'));
  assert.ok(mime.includes('Content-Disposition: inline; filename="qr-MRN-R55WD4.png"'));

  // Decode the HTML base64 section to verify XSS escaping and QR cid reference
  const htmlMarker = 'Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n';
  const htmlStart = mime.indexOf(htmlMarker);
  assert.ok(htmlStart !== -1);
  const afterHtml = mime.slice(htmlStart + htmlMarker.length);
  const htmlB64 = afterHtml.split('\r\n--alt_MRN-R55WD4_mrn--')[0].replace(/\r\n/g, '');
  const htmlDecoded = Buffer.from(htmlB64, 'base64').toString('utf8');

  assert.ok(htmlDecoded.includes('src="cid:qr-ticket"'));
  assert.ok(htmlDecoded.includes('MRN-R55WD4'));
  assert.ok(htmlDecoded.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!htmlDecoded.includes('<script>alert(1)</script>'));
  assert.ok(htmlDecoded.includes('Ani &amp; Clara'));
});

test('buildQrTicketMimeMessage strips CR/LF from email headers to prevent header injection', () => {
  const injectedRecord: RegistrationRecord = {
    ...sampleRecord,
    email: 'victim@example.com\r\nBcc: evil@attacker.test',
  };
  const mime = buildQrTicketMimeMessage(injectedRecord, 'AAAA', 'maranathajki@gmail.com');
  const toLine = mime.split('\r\n').find((line) => line.startsWith('To:'));
  assert.ok(toLine);
  assert.ok(!toLine.includes('\n'));
  assert.ok(!mime.includes('\r\nBcc:'));
});

test('encodeBase64Url produces URL-safe unpadded base64', () => {
  const encoded = encodeBase64Url('Halo JKI Maranatha +/=');
  assert.ok(!encoded.includes('+'));
  assert.ok(!encoded.includes('/'));
  assert.ok(!encoded.includes('='));
});
