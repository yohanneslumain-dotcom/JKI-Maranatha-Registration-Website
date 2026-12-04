import React from 'react';
import { EVENT_INFO } from '../constants/eventConfig';

interface HeaderProps {
  activeView: 'public' | 'admin';
  onGoHome: () => void;
  onJumpToRegister: () => void;
  onOpenContact: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeView,
  onGoHome,
  onJumpToRegister,
  onOpenContact,
}) => {
  return (
    <header className="no-print sticky top-0 z-30 bg-[#FAF8F4]/95 backdrop-blur-sm border-b border-[#E6DFD3]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            if (activeView === 'admin') {
              e.preventDefault();
              onGoHome();
            }
          }}
          className="font-serif text-xl font-semibold tracking-tight text-[#14362A] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#14362A]"
        >
          {EVENT_INFO.churchName}
        </a>

        {/* Zone 2: 4 concise single-line navigation links */}
        <nav
          aria-label="Navigasi Utama"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
        >
          <a
            href="#ketentuan"
            onClick={() => {
              if (activeView === 'admin') onGoHome();
            }}
            className="hover:text-[#14362A] transition-colors whitespace-nowrap shrink-0"
          >
            Ketentuan
          </a>
          <a
            href="#jadwal"
            onClick={() => {
              if (activeView === 'admin') onGoHome();
            }}
            className="hover:text-[#14362A] transition-colors whitespace-nowrap shrink-0"
          >
            Jadwal
          </a>
          <a
            href="#pendaftaran"
            onClick={() => {
              if (activeView === 'admin') onGoHome();
            }}
            className="hover:text-[#14362A] transition-colors whitespace-nowrap shrink-0"
          >
            Pendaftaran
          </a>
          <a
            href="#kontak"
            onClick={(e) => {
              e.preventDefault();
              onOpenContact();
            }}
            className="hover:text-[#14362A] transition-colors whitespace-nowrap shrink-0"
          >
            Narahubung
          </a>
        </nav>

        {/* Zone 3: 1 primary CTA */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={activeView === 'admin' ? onGoHome : onJumpToRegister}
            className="px-4 py-2 text-sm font-medium text-white bg-[#7F1D1D] rounded-lg hover:bg-[#661515] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7F1D1D]"
          >
            {activeView === 'admin' ? 'Kembali ke Formulir' : 'Daftar Sekarang'}
          </button>
        </div>
      </div>
    </header>
  );
};
