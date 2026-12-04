import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNameIndexFromRecords,
  findIntraFormDuplicateNames,
  findRegisteredNameConflicts,
  formatDuplicateNameWarning,
  isPlaceholderCompanionName,
  normalizePersonName,
} from './nameRegistry';
import { extractNameRecordsFromSheetCsv } from './googleSheetImport';

test('normalizePersonName trims, collapses spaces, and lowercases', () => {
  assert.equal(normalizePersonName('  Aurel   Agna  Maretha '), 'aurel agna maretha');
  assert.equal(isPlaceholderCompanionName('Pendamping 1'), true);
  assert.equal(isPlaceholderCompanionName('Pendamping 3'), true);
  assert.equal(isPlaceholderCompanionName('-'), true);
  assert.equal(isPlaceholderCompanionName('Aurel Agna Maretha'), false);
});

test('buildNameIndexFromRecords indexes both primary and companion names with registeredBy attribution', () => {
  const index = buildNameIndexFromRecords([
    {
      emailHash: 'hash-1',
      fullName: 'Axel Agna Delvino',
      companions: ['Aurel Agna Maretha', 'Pendamping 2'],
    },
    {
      emailHash: 'hash-2',
      fullName: 'Setia Turbianto',
      companions: ['Agustine Muljati'],
    },
  ]);

  assert.equal(index.has('pendamping 2'), false);
  assert.deepEqual(index.get('axel agna delvino')?.registeredBy, 'Axel Agna Delvino');
  assert.deepEqual(index.get('aurel agna maretha')?.registeredBy, 'Axel Agna Delvino');
  assert.deepEqual(index.get('aurel agna maretha')?.role, 'companion');
  assert.deepEqual(index.get('agustine muljati')?.registeredBy, 'Setia Turbianto');
});

test('findRegisteredNameConflicts blocks duplicate primary and companion names and names who registered them', () => {
  const index = buildNameIndexFromRecords([
    {
      emailHash: 'hash-1',
      fullName: 'Axel Agna Delvino',
      companions: ['Aurel Agna Maretha'],
    },
  ]);

  // Case 1: Existing companion tries to register as primary registrant
  const asPrimary = findRegisteredNameConflicts(
    { fullName: '  aurel  agna maretha ', companions: [] },
    index
  );
  assert.equal(asPrimary.length, 1);
  assert.equal(asPrimary[0].field, 'fullName');
  assert.equal(asPrimary[0].registeredBy, 'Axel Agna Delvino');
  assert.match(
    formatDuplicateNameWarning(asPrimary[0]),
    /Nama "aurel agna maretha" sudah didaftarkan oleh pendaftar Axel Agna Delvino/
  );

  // Case 2: New primary registrant tries to add existing companion or primary in rombongan
  const asCompanion = findRegisteredNameConflicts(
    {
      fullName: 'Jemaat Baru',
      companions: ['Teman Baru', 'AXEL AGNA DELVINO', 'Aurel Agna Maretha'],
    },
    index
  );
  assert.equal(asCompanion.length, 2);
  assert.equal(asCompanion[0].field, 'companion');
  assert.equal(asCompanion[0].companionIndex, 1);
  assert.equal(asCompanion[0].registeredBy, 'Axel Agna Delvino');
  assert.equal(asCompanion[1].companionIndex, 2);
  assert.equal(asCompanion[1].registeredBy, 'Axel Agna Delvino');
});

test('findIntraFormDuplicateNames flags primary name repeated in companion slot or duplicate companion entries', () => {
  const dupErrors = findIntraFormDuplicateNames('Budi Santoso', [
    'budi   santoso',
    'Siti Aminah',
    'siti aminah',
  ]);

  assert.match(dupErrors[0] ?? '', /sama dengan nama pendaftar utama/);
  assert.equal(dupErrors[1], undefined);
  assert.match(dupErrors[2] ?? '', /sudah diisi pada Pendamping 2/);
});

test('findRegisteredNameConflicts catches punctuation, honorific, parenthetical, and dash-separated variants', () => {
  const index = buildNameIndexFromRecords([
    {
      emailHash: 'hash-1',
      fullName: 'Levi',
      companions: ['Ella - Levi - tegar - dedik'],
    },
    {
      emailHash: 'hash-2',
      fullName: 'Olly Landa Laloan',
      companions: ['Bpk. Budhi Hartono', 'ibu Wiesye elly ( oma )'],
    },
    {
      emailHash: 'hash-3',
      fullName: 'Gabriel Andi Pratama',
      companions: ['-Bambang Mariyono Pamungkas', 'jevon.'],
    },
  ]);

  const ella = findRegisteredNameConflicts({ fullName: 'Ella', companions: [] }, index);
  assert.equal(ella.length, 1);
  assert.equal(ella[0].registeredBy, 'Levi');

  const budhi = findRegisteredNameConflicts({ fullName: 'Budhi Hartono', companions: ['Wiesye Elly'] }, index);
  assert.equal(budhi.length, 2);
  assert.equal(budhi[0].registeredBy, 'Olly Landa Laloan');
  assert.equal(budhi[1].registeredBy, 'Olly Landa Laloan');

  const jevonAndBambang = findRegisteredNameConflicts(
    { fullName: 'Jevon', companions: ['Bambang Mariyono Pamungkas'] },
    index
  );
  assert.equal(jevonAndBambang.length, 2);
  assert.equal(jevonAndBambang[0].registeredBy, 'Gabriel Andi Pratama');
  assert.equal(jevonAndBambang[1].registeredBy, 'Gabriel Andi Pratama');
});

test('extractNameRecordsFromSheetCsv feeds direct Sheet fallback conflict detection accurately', () => {
  const csv = [
    'Timestamp,Nama Lengkap,Nomor WhatsApp / HP,Sesi Ibadah,Jumlah Kursi,Nama Anggota Rombongan,Alamat Email',
    '10/12/2026 09:00:00,Levi,081111111111,Ibadah Pagi (08.00 WIB),4,"Ella - Levi - tegar - dedik",',
    '10/12/2026 09:05:00,Olly Landa Laloan,082222222222,Ibadah Sore (17.00 WIB),3,"Bpk. Budhi Hartono, ibu Wiesye elly ( oma )",',
  ].join('\n');

  const records = extractNameRecordsFromSheetCsv(csv);
  assert.equal(records.length, 2);

  const index = buildNameIndexFromRecords(records);
  const ellaConflict = findRegisteredNameConflicts({ fullName: 'Ella', companions: [] }, index);
  assert.equal(ellaConflict.length, 1);
  assert.equal(ellaConflict[0].registeredBy, 'Levi');

  const budhiConflict = findRegisteredNameConflicts(
    { fullName: 'Jemaat Baru', companions: ['Budhi Hartono', 'Wiesye Elly'] },
    index
  );
  assert.equal(budhiConflict.length, 2);
  assert.equal(budhiConflict[0].registeredBy, 'Olly Landa Laloan');
  assert.equal(budhiConflict[1].registeredBy, 'Olly Landa Laloan');
});


