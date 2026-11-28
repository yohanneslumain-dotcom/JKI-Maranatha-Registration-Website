import React from 'react';
import { Phone, MessageCircle } from 'lucide-react';
import { CONTACT_PERSONS, EVENT_INFO } from '../constants/eventConfig';

export const GuidelinesAndContact: React.FC = () => {
  return (
    <section id="kontak" className="no-print scroll-mt-16 snap-start py-10 lg:py-16">
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <div className="bg-[#F3EFE8]/80 border border-[#E6DFD3] rounded-xl p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <div className="lg:col-span-5">
            <p className="text-xs font-medium tracking-[0.14em] text-[#785927] mb-2">
              Bantuan & Narahubung
            </p>
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#14362A] mb-3">
              Butuh Informasi Lebih Lanjut?
            </h2>
            <p className="text-sm text-[#57534E] leading-relaxed mb-5">
              Apabila Anda memiliki pertanyaan mengenai kuota sesi, perubahan data rombongan, atau kebutuhan khusus saat ibadah, silakan hubungi panitia di samping.
            </p>
            <p className="text-xs text-[#78716C] pt-4 border-t border-[#E2DACB] leading-relaxed">
              Mari kita rayakan Natal dengan hati yang penuh sukacita dan damai sejahtera. Tuhan Yesus memberkati. — {EVENT_INFO.churchName}
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
            {CONTACT_PERSONS.map((person) => (
              <div
                key={person.name}
                className="bg-white border border-[#E6DFD3] rounded-xl p-5 flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs text-[#78716C] mb-1">Narahubung Panitia</p>
                  <p className="font-serif text-lg font-semibold text-[#1C1917]">{person.name}</p>
                  <p className="font-mono text-sm text-[#57534E] tabular-nums mt-1 mb-4">
                    {person.phoneDisplay}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={person.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>WhatsApp</span>
                  </a>
                  <a
                    href={`tel:${person.phoneTel}`}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-white border border-[#D6CEBE] rounded-lg hover:border-[#14362A] transition-colors whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Telepon</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
