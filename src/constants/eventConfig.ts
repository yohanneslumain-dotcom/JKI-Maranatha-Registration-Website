export type ServiceId = 'pagi' | 'sore';

export interface ServiceDefinition {
  id: ServiceId;
  code: string;
  title: string;
  shortLabel: string;
  timeLabel: string;
  doorsOpenLabel: string;
  description: string;
  defaultCapacity: number;
  imageUrl: string;
  imageAlt: string;
}

export interface ContactPerson {
  name: string;
  phoneDisplay: string;
  phoneTel: string;
  whatsappUrl: string;
}

export const EVENT_INFO = {
  churchName: 'JKI Maranatha',
  eventTitle: 'Ibadah Natal JKI Maranatha',
  greeting: 'Shalom Maranatha Partners',
  invitation:
    'Menyambut sukacita kelahiran Tuhan Yesus Kristus, kami mengundang seluruh keluarga besar jemaat JKI Maranatha untuk hadir dan beribadah bersama dalam perayaan Ibadah Natal tahun ini.',
  dateDisplay: 'Minggu, 27 Desember 2026',
  venueDisplay: 'Main Hall Gereja JKI Maranatha',
  deadlineDisplay: 'Minggu, 6 Desember 2026',
  defaultCapacityPerSession: 400,
  maxSeatsPerRegistration: 5,
  heroImageUrl: '/src/assets/images/jki_maranatha_facade_hero_1795855060780.jpg',
  heroImageAlt: 'Fasad Gereja JKI Maranatha dengan logo dan tulisan timbul JKI Maranatha berlatar nuansa hangat Natal',
} as const;

export const SERVICES: Record<ServiceId, ServiceDefinition> = {
  pagi: {
    id: 'pagi',
    code: 'Sesi 1',
    title: 'Ibadah Natal Sesi Pagi',
    shortLabel: 'Sesi 1 (Pagi) · 08.00 WIB',
    timeLabel: '08.00 WIB',
    doorsOpenLabel: 'Pintu dibuka 07.30 WIB',
    description: 'Ibadah perayaan Natal pagi hari bersama keluarga besar jemaat di Main Hall.',
    defaultCapacity: 400,
    imageUrl: '/src/assets/images/sesi_pagi_sanctuary_lit_1795855373216.jpg',
    imageAlt: 'Suasana Main Hall Gereja JKI Maranatha dengan pencahayaan terang menyambut Ibadah Natal Sesi Pagi',
  },
  sore: {
    id: 'sore',
    code: 'Sesi 2',
    title: 'Ibadah Natal Sesi Sore',
    shortLabel: 'Sesi 2 (Sore) · 17.00 WIB',
    timeLabel: '17.00 WIB',
    doorsOpenLabel: 'Pintu dibuka 16.30 WIB',
    description: 'Ibadah perayaan Natal sore hari dalam suasana pujian dan penyembahan bersama.',
    defaultCapacity: 400,
    imageUrl: '/src/assets/images/sesi_sore_sanctuary_lit_1795855373786.jpg',
    imageAlt: 'Suasana Main Hall Gereja JKI Maranatha dengan pencahayaan hangat untuk Ibadah Natal Sesi Sore',
  },
};

export const SERVICE_LIST: ServiceDefinition[] = [SERVICES.pagi, SERVICES.sore];

export const REGISTRATION_GUIDELINES: { index: string; title: string; detail: string }[] = [
  {
    index: '01',
    title: 'Satu Sesi & Satu Kali Daftar',
    detail:
      'Setiap jemaat hanya diperkenankan memilih 1 sesi ibadah (Pagi atau Sore) dan setiap nama, nomor WhatsApp/HP, maupun alamat email (opsional) hanya dapat didaftarkan 1 kali.',
  },
  {
    index: '02',
    title: 'Maksimal 5 Kursi per Pendaftaran',
    detail:
      'Satu formulir berlaku maksimal untuk 5 kursi (sudah termasuk pendaftar). Jika lebih dari 5 orang, silakan mengisi formulir terpisah untuk anggota lainnya.',
  },
  {
    index: '03',
    title: 'Wajib Mencantumkan Nama Pendamping',
    detail:
      'Apabila memesan 2 hingga 5 kursi, nama lengkap seluruh anggota rombongan wajib diisi agar panitia dapat mendata kursi dengan akurat.',
  },
  {
    index: '04',
    title: 'Ketentuan Usia Anak',
    detail: 'Untuk anak berusia di atas 2 tahun sudah terhitung sebagai 1 kursi penuh.',
  },
  {
    index: '05',
    title: 'Kuota Terbatas 400 Kursi per Sesi',
    detail:
      'Pendaftaran pada masing-masing sesi akan otomatis ditutup apabila kuota 400 kursi telah terpenuhi, atau paling lambat Minggu, 6 Desember 2026.',
  },
  {
    index: '06',
    title: 'Kehadiran & Bukti Registrasi',
    detail:
      'Harap hadir paling lambat 15 menit sebelum ibadah dimulai. Bagi pemesan lebih dari 1 kursi, seluruh anggota rombongan wajib datang dan masuk bersamaan sambil menunjukkan bukti pendaftaran (screenshot atau cetak) kepada usher di pintu masuk.',
  },
];

export const CONTACT_PERSONS: ContactPerson[] = [
  {
    name: 'Umi Daryani',
    phoneDisplay: '0857-4096-8833',
    phoneTel: '+6285740968833',
    whatsappUrl: 'https://wa.me/6285740968833?text=Shalom%2C%20saya%20ingin%20bertanya%20mengenai%20Pendaftaran%20Ibadah%20Natal%20JKI%20Maranatha.',
  },
  {
    name: 'Kristin Suliktyoni',
    phoneDisplay: '0812-3827-126',
    phoneTel: '+628123827126',
    whatsappUrl: 'https://wa.me/628123827126?text=Shalom%2C%20saya%20ingin%20bertanya%20mengenai%20Pendaftaran%20Ibadah%20Natal%20JKI%20Maranatha.',
  },
];

export const ADMIN_BOOTSTRAP_EMAIL = 'yohanneslumain@gmail.com';
export const ADMIN_BOOTSTRAP_EMAILS = [
  'yohanneslumain@gmail.com',
  'multimedia.jkimaranatha@gmail.com',
] as const;
export const COMMITTEE_PORTAL_EMAIL = 'panitia@jkimaranatha.org';
export const CHURCH_WORKSPACE_EMAILS = [
  'maranathajki@gmail.com',
  'multimedia.jkimaranatha@gmail.com',
] as const;

export const GOOGLE_SHEET_CONFIG = {
  spreadsheetId: '17cnYWxzS4RXnFaF8ucWM6Ouer6lBFb27H44reBMgmAA',
  spreadsheetUrl:
    'https://docs.google.com/spreadsheets/d/17cnYWxzS4RXnFaF8ucWM6Ouer6lBFb27H44reBMgmAA/edit?usp=sharing',
  spreadsheetTitle: 'Natal 2026 JKI Maranatha',
} as const;

