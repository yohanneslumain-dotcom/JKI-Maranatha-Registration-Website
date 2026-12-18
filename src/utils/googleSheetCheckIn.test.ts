import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultCheckInTabTitle,
  detectCheckInTabColumns,
  formatCheckInCompanionsCell,
  planCheckInTabUpdates,
  resolveCheckInTabTitle,
} from './googleSheetCheckIn';
import { RegistrationRecord } from './registrationValidation';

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
    checkedIn: true,
    createdAtMs: Date.UTC(2026, 11, 15, 1, 0, 0),
    ...overrides,
  };
}

const CHECKIN_HEADER = ['Checklist', 'Nama Lengkap', 'Jumlah Kursi', 'Nama Rombongan', 'Rekap Kursi'];

test('resolveCheckInTabTitle maps pagi and sore to dedicated check-in tabs excluding first tab', () => {
  const tabs = ['Form_Responses', 'Check-In Pagi', 'Check-In Sore'];
  assert.equal(resolveCheckInTabTitle(tabs, 'pagi'), 'Check-In Pagi');
  assert.equal(resolveCheckInTabTitle(tabs, 'sore'), 'Check-In Sore');

  const shortTabs = ['Form Responses 1', 'Pagi', 'Sore'];
  assert.equal(resolveCheckInTabTitle(shortTabs, 'pagi'), 'Pagi');
  assert.equal(resolveCheckInTabTitle(shortTabs, 'sore'), 'Sore');

  assert.equal(resolveCheckInTabTitle(['Form_Responses'], 'pagi'), null);
  assert.equal(defaultCheckInTabTitle('pagi'), 'Check-In Pagi');
  assert.equal(defaultCheckInTabTitle('sore'), 'Check-In Sore');
});

test('formatCheckInCompanionsCell matches Check-In Pagi / Sore bulleted style', () => {
  assert.equal(formatCheckInCompanionsCell([]), '• -');
  assert.equal(formatCheckInCompanionsCell(['Maria', 'Samuel']), '• Maria\n• Samuel');
});

test('planCheckInTabUpdates ticks existing row checkbox without overwriting Rekap Kursi or other cols', () => {
  const displayRows: string[][] = [
    CHECKIN_HEADER,
    ['FALSE', 'Adam Habib', '1', '• -', 'Terdaftar: 337 / 400\nHadir: 0'],
    ['FALSE', 'Budi Santoso', '2', '• Siti Aminah', ''],
    ['TRUE', 'Grace Natalia', '1', '• -', ''],
    ['FALSE', '', '', '', ''],
  ];

  const budi = makeRecord({ fullName: 'Budi Santoso', checkedIn: true });
  const grace = makeRecord({ fullName: 'Grace Natalia', seatCount: 1, companions: [], checkedIn: true });

  const plan = planCheckInTabUpdates({
    tabTitle: 'Check-In Pagi',
    records: [budi, grace],
    displayRows,
    formulaRow2: ['FALSE', 'Adam Habib', '1', '• -'],
  });

  assert.equal(plan.updatedExistingCount, 1);
  assert.equal(plan.alreadySyncedCount, 1);
  assert.equal(plan.insertedNewCount, 0);
  assert.equal(plan.needsFormResponseAppend.length, 0);
  assert.deepEqual(plan.updates, [
    {
      range: "'Check-In Pagi'!A3",
      values: [[true]],
    },
  ]);
});

test('planCheckInTabUpdates supports unchecking a previously checked-in participant', () => {
  const displayRows: string[][] = [
    CHECKIN_HEADER,
    ['TRUE', 'Budi Santoso', '2', '• Siti Aminah', ''],
  ];

  const plan = planCheckInTabUpdates({
    tabTitle: 'Check-In Sore',
    records: [makeRecord({ serviceId: 'sore', checkedIn: false })],
    displayRows,
  });

  assert.equal(plan.updatedExistingCount, 1);
  assert.deepEqual(plan.updates, [
    {
      range: "'Check-In Sore'!A2",
      values: [[false]],
    },
  ]);
});

test('planCheckInTabUpdates writes new web registrants into first empty row on static tabs', () => {
  const displayRows: string[][] = [
    CHECKIN_HEADER,
    ['FALSE', 'Adam Habib', '1', '• -', 'Terdaftar: 2 / 400'],
    ['FALSE', '', '', '', ''],
    ['FALSE', '', '', '', ''],
  ];

  const firstNew = makeRecord({
    fullName: 'Daniel Wijaya',
    serviceId: 'sore',
    seatCount: 3,
    companions: ['Maria', 'Samuel'],
    checkedIn: true,
  });
  const secondNew = makeRecord({
    emailHash: 'b'.repeat(64),
    fullName: 'Grace Natalia',
    serviceId: 'sore',
    seatCount: 1,
    companions: [],
    checkedIn: true,
  });

  const plan = planCheckInTabUpdates({
    tabTitle: 'Check-In Sore',
    records: [firstNew, secondNew],
    displayRows,
  });

  assert.equal(plan.insertedNewCount, 2);
  assert.equal(plan.updates.length, 2);
  assert.deepEqual(plan.updates[0], {
    range: "'Check-In Sore'!A3:D3",
    values: [[true, 'Daniel Wijaya', 3, '• Maria\n• Samuel']],
  });
  assert.deepEqual(plan.updates[1], {
    range: "'Check-In Sore'!A4:D4",
    values: [[true, 'Grace Natalia', 1, '• -']],
  });
});

test('planCheckInTabUpdates defers missing registrants to Form_Responses when tab uses formula', () => {
  const cols = detectCheckInTabColumns(CHECKIN_HEADER, [
    'FALSE',
    '=SORT(FILTER(Form_Responses!B2:B, Form_Responses!D2:D="Pagi (08.00 WIB)"))',
    '1',
    '• -',
  ]);
  assert.equal(cols.isFormulaPopulated, true);

  const plan = planCheckInTabUpdates({
    tabTitle: 'Check-In Pagi',
    records: [makeRecord({ fullName: 'Peserta Baru Web', checkedIn: true })],
    displayRows: [CHECKIN_HEADER, ['FALSE', 'Adam Habib', '1', '• -']],
    formulaRow2: [
      'FALSE',
      '=SORT(FILTER(Form_Responses!B2:B, Form_Responses!D2:D="Pagi (08.00 WIB)"))',
    ],
  });

  assert.equal(plan.needsFormResponseAppend.length, 1);
  assert.equal(plan.needsFormResponseAppend[0].fullName, 'Peserta Baru Web');
  assert.equal(plan.updates.length, 0);
});
