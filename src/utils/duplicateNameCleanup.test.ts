import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findExactDuplicateClusters,
  findMatchingSheetRowNumbersForDeletion,
  findMatchingStaticCheckInRowsForDeletion,
  getDefaultSelectedDuplicateHashes,
} from './duplicateNameCleanup';
import { RegistrationRecord } from './registrationValidation';

function makeRec(overrides: Partial<RegistrationRecord>): RegistrationRecord {
  return {
    emailHash: '0'.repeat(64),
    email: 'noemail.111111111111@sheet.jkimaranatha.org',
    fullName: 'Risa Elwarin',
    phone: '081225034034',
    serviceId: 'pagi',
    seatCount: 1,
    companions: [],
    ticketCode: 'MRN-AAA111',
    checkedIn: false,
    createdAtMs: 1_000,
    ...overrides,
  };
}

test('findExactDuplicateClusters identifies 100% identical primary names in the same service and ignores different services', () => {
  const risa1 = makeRec({ emailHash: '1'.repeat(64), serviceId: 'pagi', createdAtMs: 1000 });
  const risa2 = makeRec({ emailHash: '2'.repeat(64), serviceId: 'pagi', createdAtMs: 2000 });
  const risa3 = makeRec({ emailHash: '3'.repeat(64), serviceId: 'pagi', createdAtMs: 3000 });

  const ekaPagi = makeRec({
    emailHash: '4'.repeat(64),
    fullName: 'Eka Theresia',
    email: 'ekatlubis96@gmail.com',
    serviceId: 'pagi',
    createdAtMs: 5000,
  });
  const ekaSore = makeRec({
    emailHash: '5'.repeat(64),
    fullName: 'Eka Theresia',
    serviceId: 'sore',
    createdAtMs: 4000,
  });
  const budiSore1 = makeRec({
    emailHash: '7'.repeat(64),
    fullName: 'Budi Santoso',
    email: 'budi@example.com',
    serviceId: 'sore',
    createdAtMs: 5000,
  });
  const budiSore2 = makeRec({
    emailHash: '8'.repeat(64),
    fullName: 'Budi Santoso',
    serviceId: 'sore',
    createdAtMs: 4000, // earlier timestamp, but no real email -> budiSore1 is kept
  });

  const unique = makeRec({
    emailHash: '6'.repeat(64),
    fullName: 'Daniel Wijaya',
    email: 'daniel@example.com',
    serviceId: 'pagi',
  });

  const clusters = findExactDuplicateClusters([
    risa3,
    risa1,
    risa2,
    ekaSore,
    ekaPagi,
    budiSore2,
    budiSore1,
    unique,
  ]);
  assert.equal(clusters.length, 2);

  const selected = getDefaultSelectedDuplicateHashes(clusters);
  assert.equal(selected.length, 3);
  assert.ok(selected.includes('2'.repeat(64)));
  assert.ok(selected.includes('3'.repeat(64)));
  assert.ok(selected.includes('8'.repeat(64)));
  assert.ok(!selected.includes('1'.repeat(64)));
  assert.ok(!selected.includes('4'.repeat(64)));
  assert.ok(!selected.includes('5'.repeat(64)));
  assert.ok(!selected.includes('7'.repeat(64)));
});

test('findExactDuplicateClusters ignores cross-role companion matches and cross-service pairs', () => {
  const kezia = makeRec({
    emailHash: 'a'.repeat(64),
    fullName: 'Kezia Ega Naftali',
    serviceId: 'pagi',
    seatCount: 2,
    companions: ['Endang Sriwiji Mumpuni'],
    createdAtMs: 1000,
  });
  const endang = makeRec({
    emailHash: 'b'.repeat(64),
    fullName: 'Endang Sriwiji Mumpuni',
    serviceId: 'pagi',
    seatCount: 2,
    companions: ['Kezia Ega Naftali'],
    createdAtMs: 2000,
  });

  const louise = makeRec({
    emailHash: 'c'.repeat(64),
    fullName: 'Louise',
    serviceId: 'pagi',
    seatCount: 5,
    companions: ['A', 'B', 'C', 'D'],
    createdAtMs: 1000,
  });
  const eka = makeRec({
    emailHash: 'd'.repeat(64),
    fullName: 'Eka kristianti',
    serviceId: 'pagi',
    seatCount: 5,
    companions: ['Louise', 'hendi', 'beny', 'joshua'],
    createdAtMs: 3000,
  });

  const noviPagi = makeRec({
    emailHash: 'e'.repeat(64),
    fullName: 'Novi',
    serviceId: 'pagi',
    seatCount: 2,
    companions: ['Andi'],
    createdAtMs: 1000,
  });
  const nofiyiantiSore = makeRec({
    emailHash: 'f'.repeat(64),
    fullName: 'Nofiyianti Telaumbanua',
    serviceId: 'sore',
    seatCount: 2,
    companions: ['Novi'],
    createdAtMs: 2000,
  });

  const clusters = findExactDuplicateClusters([kezia, endang, louise, eka, noviPagi, nofiyiantiSore]);
  assert.equal(clusters.length, 0);
  assert.deepEqual(getDefaultSelectedDuplicateHashes(clusters), []);
});

test('findMatchingSheetRowNumbersForDeletion matches exact rows and sorts descending so row deletion never shifts targets', () => {
  const header = [
    'Timestamp',
    'Nama Lengkap',
    'Nomor WhatsApp / HP',
    'Sesi Ibadah',
    'Jumlah Kursi yang Dipesan',
    'Nama Anggota Rombongan',
    'Email address',
  ];
  const sheetRows: string[][] = [
    header,
    ['22/11/2026 10:33:23', 'Eka Theresia', '081270744003', 'Pagi (08.00 WIB)', '1 Kursi (Hanya sendiri)', '-', 'ekatlubis96@gmail.com'],
    ['29/11/2026 17:46:32', 'Eka Theresia', '081270744003', 'Sore (17.00 WIB)', '1 Kursi (Hanya sendiri)', '-', ''],
    ['29/11/2026 18:22:17', 'Risa Elwarin ', '081225034034', 'Pagi (08.00 WIB)', '1 Kursi (Hanya sendiri)', '-', ''],
    ['29/11/2026 18:24:13', 'Risa Elwarin ', '081225034034', 'Pagi (08.00 WIB)', '1 Kursi (Hanya sendiri)', '-', ''],
    ['06/12/2026 11:37:13', 'Risa Elwarin ', '0812-2503-4034', 'Pagi (08.00 WIB)', '1 Kursi (Hanya sendiri)', '-', ''],
  ];

  const deleteEkaSore = makeRec({
    emailHash: 'e'.repeat(64),
    fullName: 'Eka Theresia',
    serviceId: 'sore',
    createdAtMs: Date.UTC(2026, 10, 29, 10, 46, 32), // 17:46:32 WIB
  });
  const deleteRisa2 = makeRec({
    emailHash: 'f'.repeat(64),
    fullName: 'Risa Elwarin',
    serviceId: 'pagi',
    createdAtMs: Date.UTC(2026, 10, 29, 11, 24, 13), // 18:24:13 WIB
  });
  const deleteRisa3 = makeRec({
    emailHash: '9'.repeat(64),
    fullName: 'Risa Elwarin',
    serviceId: 'pagi',
    createdAtMs: Date.UTC(2026, 11, 6, 4, 37, 13), // 11:37:13 WIB
  });

  const res = findMatchingSheetRowNumbersForDeletion([deleteEkaSore, deleteRisa2, deleteRisa3], sheetRows);
  assert.deepEqual(res.matchedRowNumbersDesc, [6, 5, 3]);
  assert.equal(res.unmatchedEmailHashes.length, 0);
});

test('findMatchingStaticCheckInRowsForDeletion skips formula tabs and returns descending rows on static tabs', () => {
  const rec = makeRec({ fullName: 'Risa Elwarin', seatCount: 1, companions: [] });
  const header = ['Checklist', 'Nama Lengkap', 'Jumlah Kursi', 'Nama Rombongan'];
  const rows = [
    header,
    ['FALSE', 'Adam Habib', '1', '• -'],
    ['FALSE', 'Risa Elwarin', '1', '• -'],
  ];

  assert.deepEqual(
    findMatchingStaticCheckInRowsForDeletion([rec], rows, ['FALSE', '=SORT(Form_Responses!B2:B)']),
    []
  );
  assert.deepEqual(findMatchingStaticCheckInRowsForDeletion([rec], rows, []), [3]);
});
