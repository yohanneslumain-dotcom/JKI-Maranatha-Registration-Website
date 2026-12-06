import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppendRangeA1,
  buildAppendValuesForSheet,
  findLastNonEmptyRowNumber,
  findRecordsMissingFromSheet,
  formatRecordAsSheetRow,
  isSyntheticSheetEmail,
} from './googleSheetAppend';
import { RegistrationRecord } from './registrationValidation';

const SAMPLE_SHEET_HEADER = [
  'Timestamp',
  'Nama Lengkap',
  'Nomor WhatsApp / HP',
  'Sesi Ibadah',
  'Jumlah Kursi yang Dipesan',
  'Nama Anggota Rombongan',
  'Email address',
];

function makeRecord(overrides: Partial<RegistrationRecord>): RegistrationRecord {
  return {
    emailHash: 'a'.repeat(64),
    email: 'budi@example.com',
    fullName: 'Budi Santoso',
    phone: '081234567890',
    serviceId: 'pagi',
    seatCount: 2,
    companions: ['Siti Aminah'],
    ticketCode: 'MRN-ABC123',
    checkedIn: false,
    createdAtMs: Date.UTC(2026, 11, 4, 8, 15, 30), // 15:15:30 WIB
    ...overrides,
  };
}

test('findRecordsMissingFromSheet returns only web-app records not yet in Google Sheet', async () => {
  const sheetRows: string[][] = [
    SAMPLE_SHEET_HEADER,
    [
      '22/11/2026 08:28:21',
      'Setia Turbianto',
      '081325890414',
      'Pagi (08.00 WIB)',
      '2 Kursi (Termasuk saya)',
      'Agustine Muljati',
      'sachioalfonso2@gmail.com',
    ],
    [
      '23/11/2026 15:20:30',
      'Veronica Reni (kel. devi natalia)',
      '089635785566',
      'Pagi (08.00 WIB)',
      '1 Kursi (Hanya sendiri)',
      '-',
      'sachioalfonso2@gmail.com',
    ],
    [
      '04/12/2026 14:30:50',
      'Yongky kurniawan',
      '082314332099',
      'Pagi (08.00 WIB)',
      '4 Kursi (Termasuk saya)',
      'Octavia, raphael, jevon',
      '',
    ],
  ];

  const existingReal = makeRecord({
    fullName: 'Setia Turbianto',
    email: 'sachioalfonso2@gmail.com',
    phone: '081325890414',
    createdAtMs: 1000,
  });

  const existingNoEmail = makeRecord({
    fullName: 'Yongky kurniawan',
    email: 'noemail.ed39221faa3f@sheet.jkimaranatha.org',
    phone: '082314332099',
    seatCount: 4,
    companions: ['Octavia', 'raphael', 'jevon'],
    createdAtMs: 2000,
  });

  const newerWebApp = makeRecord({
    fullName: 'Daniel Wijaya',
    email: 'daniel.wijaya@gmail.com',
    phone: '081987654321',
    serviceId: 'sore',
    seatCount: 3,
    companions: ['Maria', 'Samuel'],
    createdAtMs: 4000,
  });

  const olderWebApp = makeRecord({
    fullName: 'Grace Natalia',
    email: 'grace.natalia@gmail.com',
    phone: '+62 812-3333-4444',
    serviceId: 'pagi',
    seatCount: 1,
    companions: [],
    createdAtMs: 3000,
  });

  const missing = await findRecordsMissingFromSheet(
    [newerWebApp, existingReal, existingNoEmail, olderWebApp],
    sheetRows
  );

  assert.equal(missing.length, 2);
  assert.equal(missing[0].fullName, 'Grace Natalia');
  assert.equal(missing[1].fullName, 'Daniel Wijaya');
});

test('formatRecordAsSheetRow and buildAppendValuesForSheet match Google Form sheet columns', () => {
  const rec = makeRecord({
    fullName: 'Daniel Wijaya',
    email: 'daniel.wijaya@gmail.com',
    phone: '081987654321',
    serviceId: 'sore',
    seatCount: 3,
    companions: ['Maria', 'Samuel'],
    createdAtMs: Date.UTC(2026, 11, 4, 8, 15, 30),
  });

  const row = formatRecordAsSheetRow(rec, SAMPLE_SHEET_HEADER);
  assert.deepEqual(row, [
    '04/12/2026 15:15:30',
    'Daniel Wijaya',
    '081987654321',
    'Sore (17.00 WIB)',
    '3 Kursi (Termasuk saya)',
    'Maria, Samuel',
    'daniel.wijaya@gmail.com',
  ]);

  assert.equal(isSyntheticSheetEmail('noemail.aabbccddeeff@sheet.jkimaranatha.org'), true);
  assert.equal(isSyntheticSheetEmail('sheetdup.001122334455@sheet.jkimaranatha.org'), true);
  assert.equal(isSyntheticSheetEmail('daniel.wijaya@gmail.com'), false);

  const batch = buildAppendValuesForSheet([rec], SAMPLE_SHEET_HEADER);
  assert.equal(batch.length, 1);
});

test('findLastNonEmptyRowNumber and buildAppendRangeA1 anchor below blank row 2 and trailing blanks', () => {
  const rowsWithBlankGap: string[][] = [
    SAMPLE_SHEET_HEADER,
    ['', '', '', '', '', '', ''],
    ['22/11/2026 08:28:21', 'Setia Turbianto', '081325890414', 'Pagi (08.00 WIB)', '2 Kursi (Termasuk saya)', 'Agustine Muljati', 'sachioalfonso2@gmail.com'],
    ['04/12/2026 16:26:38', 'Axel Agna Delvino', '085926131429', 'Pagi (08.00 WIB)', '2 Kursi (Termasuk saya)', 'Aurel Agna Maretha', ''],
    ['', '', '', '', '', '', ''],
  ];

  assert.equal(findLastNonEmptyRowNumber(rowsWithBlankGap), 4);
  assert.equal(buildAppendRangeA1(rowsWithBlankGap, SAMPLE_SHEET_HEADER), 'A4:G4');
  assert.equal(findLastNonEmptyRowNumber([]), 1);
  assert.equal(buildAppendRangeA1([SAMPLE_SHEET_HEADER], SAMPLE_SHEET_HEADER), 'A1:G1');
});

test('formatRecordAsSheetRow omits placeholder 00000000 phone and deduplicates blank-phone Sheet rows', async () => {
  const noPhoneRec = makeRecord({
    fullName: 'Maria Tan',
    email: 'noemail.abcdef123456@sheet.jkimaranatha.org',
    phone: '00000000',
    serviceId: 'pagi',
    seatCount: 1,
    companions: [],
  });

  const row = formatRecordAsSheetRow(noPhoneRec, SAMPLE_SHEET_HEADER);
  assert.equal(row[2], '');

  const missing = await findRecordsMissingFromSheet([noPhoneRec], [
    SAMPLE_SHEET_HEADER,
    ['04/12/2026 15:15:30', 'Maria Tan', '', 'Pagi (08.00 WIB)', '1 Kursi (Hanya sendiri)', '-', ''],
  ]);
  assert.equal(missing.length, 0);
});

