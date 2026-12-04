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
