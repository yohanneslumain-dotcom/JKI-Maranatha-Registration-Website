import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSheetContentSuppressionHash,
  normalizeSheetCompanions,
  normalizeSheetContentKey,
  parseAllSheetRows,
  parseCsvRows,
  parseSheetSeatCount,
  parseSheetServiceId,
  sanitizeSheetPhone,
} from './googleSheetImport';

test('parseCsvRows parses quoted commas and CRLF accurately', () => {
  const csv = [
    'Timestamp,Nama Lengkap,Nomor WhatsApp / HP,Sesi Ibadah,Jumlah Kursi yang Dipesan,Nama Anggota Rombongan,Email address',
    '30/11/2026 08:10:25,Retno mahestri,085640352251,Pagi (08.00 WIB),4 Kursi (Termasuk saya),"Sutrisno gadiel,evan",',
    '30/11/2026 10:11:30,FINI LM TNUNAY ,085337803646,Sore (17.00 WIB),1 Kursi (Hanya sendiri),-,',
  ].join('\r\n');

  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][5], 'Sutrisno gadiel,evan');
  assert.equal(rows[2][3], 'Sore (17.00 WIB)');
});

test('normalizeSheetCompanions handles self-included lists, space pairs, and missing slots cleanly', () => {
  // Self included in 4-seat list -> strips registrant so exactly 3 companions remain
  assert.deepEqual(
    normalizeSheetCompanions('Rumbiyati,Edy Supeno,Pak Pargito,bu Pargito', 4, 'Rumbiyati'),
    ['Edy Supeno', 'Pak Pargito', 'bu Pargito']
  );

  // Incomplete 4-seat list ("Sutrisno gadiel,evan") -> pads 3rd slot so firestore.rules passes
  assert.deepEqual(normalizeSheetCompanions('Sutrisno gadiel,evan', 4, 'Retno mahestri'), [
    'Sutrisno gadiel',
    'evan',
    'Pendamping 3',
  ]);

  // Space-separated 2 names for 3 seats ("Andy Cindy")
  assert.deepEqual(normalizeSheetCompanions('Andy Cindy', 3, 'Satriyo Adi'), ['Andy', 'Cindy']);

  // Solo 1 seat ignores "-"
  assert.deepEqual(normalizeSheetCompanions('-', 1, 'FINI LM TNUNAY'), []);
});

test('parseAllSheetRows generates deterministic valid emails for empty-email Form rows', async () => {
  const csv = [
    'Timestamp,Nama Lengkap,Nomor WhatsApp / HP,Sesi Ibadah,Jumlah Kursi yang Dipesan,Nama Anggota Rombongan,Email address',
    '30/11/2026 08:10:25,Retno mahestri,085640352251,Pagi (08.00 WIB),4 Kursi (Termasuk saya),"Sutrisno gadiel,evan",',
    '22/11/2026 08:28:21,Setia Turbianto,081325890414,Pagi (08.00 WIB),2 Kursi (Termasuk saya),"Agustine Muljati, Setia Turbianto",sachioalfonso2@gmail.com',
  ].join('\n');

  const parsed1 = await parseAllSheetRows(parseCsvRows(csv));
  const parsed2 = await parseAllSheetRows(parseCsvRows(csv));

  assert.equal(parsed1.length, 2);
  assert.equal(parsed1[0].hasPlaceholderEmail, true);
  assert.match(parsed1[0].email, /^noemail\.[a-f0-9]{12}@sheet\.jkimaranatha\.org$/);
  assert.equal(parsed1[0].email, parsed2[0].email); // deterministic across sync runs
  assert.equal(parsed1[0].companions.length, 3);

  assert.equal(parsed1[1].hasPlaceholderEmail, false);
  assert.equal(parsed1[1].email, 'sachioalfonso2@gmail.com');
  assert.deepEqual(parsed1[1].companions, ['Agustine Muljati']);
});

test('sanitizeSheetPhone, parseSheetServiceId, and parseSheetSeatCount handle real formats', () => {
  assert.equal(sanitizeSheetPhone('081325890414'), '081325890414');
  assert.equal(sanitizeSheetPhone('+62 812-2665-9341'), '+62 812-2665-9341');
  assert.equal(parseSheetServiceId('Sore (17.00 WIB)'), 'sore');
  assert.equal(parseSheetServiceId('Pagi (08.00 WIB)'), 'pagi');
  assert.equal(parseSheetSeatCount('5 Kursi (Termasuk saya)'), 5);
});

test('parseAllSheetRows keeps both rows when two different people share the same email in Google Sheet', async () => {
  const csv = [
    'Timestamp,Nama Lengkap,Nomor WhatsApp / HP,Sesi Ibadah,Jumlah Kursi yang Dipesan,Nama Anggota Rombongan,Email address',
    '22/11/2026 09:08:52,Devi Natalia Setyani,089635785566,Pagi (08.00 WIB),2 Kursi (Termasuk saya),Suami,devinatalia12setyani@gmail.com',
    '23/11/2026 15:20:30,Veronica Reni (kel. devi natalia),089635785566,Pagi (08.00 WIB),1 Kursi (Hanya sendiri),-,devinatalia12setyani@gmail.com',
  ].join('\n');

  const parsed1 = await parseAllSheetRows(parseCsvRows(csv));
  const parsed2 = await parseAllSheetRows(parseCsvRows(csv));

  assert.equal(parsed1.length, 2);
  assert.equal(parsed1[0].email, 'devinatalia12setyani@gmail.com');
  assert.equal(parsed1[0].hasPlaceholderEmail, false);
  assert.match(parsed1[1].email, /^sheetdup\.[a-f0-9]{12}@sheet\.jkimaranatha\.org$/);
  assert.equal(parsed1[1].hasPlaceholderEmail, true);
  assert.equal(parsed1[1].email, parsed2[1].email);
});

test('normalizeSheetContentKey and computeSheetContentSuppressionHash scope strictly by service and normalize phone', async () => {
  const keyA = normalizeSheetContentKey('pagi', '  Risa   Elwarin ', '+62 812-2503-4034');
  const keyB = normalizeSheetContentKey('pagi', 'risa elwarin', '081225034034');
  const keySore = normalizeSheetContentKey('sore', 'Risa Elwarin', '081225034034');
  const keyZeroPhone = normalizeSheetContentKey('pagi', 'Endang w', '00000000');
  const keyEmptyPhone = normalizeSheetContentKey('pagi', 'Endang w', '');

  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keySore);
  assert.equal(keyZeroPhone, keyEmptyPhone);

  const hashA = await computeSheetContentSuppressionHash('pagi', 'Risa Elwarin', '+62 812-2503-4034');
  const hashB = await computeSheetContentSuppressionHash('pagi', 'risa elwarin', '081225034034');
  const hashSore = await computeSheetContentSuppressionHash('sore', 'Risa Elwarin', '081225034034');

  assert.match(hashA, /^[a-f0-9]{64}$/);
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashSore);
});
