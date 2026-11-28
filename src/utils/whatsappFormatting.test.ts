import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppTicketCaption,
  normalizeWhatsAppPhone,
  validateWhatsAppTicketPayload,
} from './whatsappFormatting';

test('normalizeWhatsAppPhone converts Indonesian formats to @s.whatsapp.net JID', () => {
  assert.deepEqual(normalizeWhatsAppPhone('0857-4096-8833'), {
    digits: '6285740968833',
    jid: '6285740968833@s.whatsapp.net',
    display: '+6285740968833',
  });

  assert.deepEqual(normalizeWhatsAppPhone('+62 812 3827 126'), {
    digits: '628123827126',
    jid: '628123827126@s.whatsapp.net',
    display: '+628123827126',
  });

  assert.deepEqual(normalizeWhatsAppPhone('81234567890'), {
    digits: '6281234567890',
    jid: '6281234567890@s.whatsapp.net',
    display: '+6281234567890',
  });
});

test('normalizeWhatsAppPhone rejects invalid or short numbers', () => {
  assert.equal(normalizeWhatsAppPhone('12345'), null);
  assert.equal(normalizeWhatsAppPhone('abc081234567'), null);
  assert.equal(normalizeWhatsAppPhone(''), null);
});

test('buildWhatsAppTicketCaption includes ticket code, session, and companions', () => {
  const caption = buildWhatsAppTicketCaption({
    fullName: 'Yohannes Lumain',
    ticketCode: 'MRN-YPEKE9',
    serviceId: 'pagi',
    seatCount: 3,
    companions: ['Maria', 'Daniel'],
  });

  assert.match(caption, /Shalom \*Yohannes Lumain\*/);
  assert.match(caption, /MRN-YPEKE9/);
  assert.match(caption, /Ibadah Natal Sesi Pagi \(08\.00 WIB\)/);
  assert.match(caption, /3 kursi/);
  assert.match(caption, /Maria, Daniel/);
  assert.match(caption, /datang dan masuk bersamaan/);
});

test('validateWhatsAppTicketPayload accepts valid record and rejects invalid ticketCode', () => {
  const valid = validateWhatsAppTicketPayload({
    fullName: 'Budi Santoso',
    phone: '08123456789',
    serviceId: 'sore',
    seatCount: 2,
    companions: ['Sari Santoso'],
    ticketCode: 'mrn-ab12cd',
  });

  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.data.ticketCode, 'MRN-AB12CD');
    assert.equal(valid.phone.jid, '628123456789@s.whatsapp.net');
  }

  const badCode = validateWhatsAppTicketPayload({
    fullName: 'Budi',
    phone: '08123456789',
    serviceId: 'pagi',
    seatCount: 1,
    companions: [],
    ticketCode: 'INVALID',
  });
  assert.equal(badCode.valid, false);
});
