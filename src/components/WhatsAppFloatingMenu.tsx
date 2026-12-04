import React, { useEffect, useRef } from 'react';
import { Phone, X } from 'lucide-react';
import { CONTACT_PERSONS, EVENT_INFO } from '../constants/eventConfig';

interface WhatsAppFloatingMenuProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
}

const WhatsAppLogoIcon: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M16.01 4.5C9.68 4.5 4.55 9.61 4.55 15.92C4.55 18.08 5.15 20.19 6.29 22.02L4.45 28.5L11.11 26.75C12.88 27.71 14.87 28.22 16.9 28.22H16.91C23.24 28.22 28.37 23.11 28.37 16.8C28.37 13.75 27.18 10.88 25.02 8.72C22.86 6.57 19.99 4.5 16.01 4.5Z"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M21.46 19.16C21.17 19.01 19.72 18.3 19.45 18.2C19.18 18.1 18.99 18.05 18.79 18.35C18.59 18.65 18.03 19.31 17.86 19.51C17.69 19.71 17.51 19.73 17.22 19.58C16.92 19.43 15.96 19.12 14.82 18.1C13.93 17.31 13.34 16.33 13.16 16.03C12.99 15.73 13.14 15.57 13.29 15.42C13.43 15.29 13.59 15.08 13.73 14.91C13.88 14.74 13.93 14.61 14.03 14.42C14.13 14.22 14.08 14.05 14 13.9C13.93 13.75 13.34 12.31 13.09 11.71C12.85 11.13 12.6 11.21 12.42 11.2C12.25 11.19 12.05 11.19 11.86 11.19C11.66 11.19 11.34 11.26 11.07 11.56C10.8 11.86 10.03 12.57 10.03 14.01C10.03 15.45 11.09 16.84 11.24 17.04C11.39 17.24 13.32 20.22 16.29 21.5C17 21.81 17.55 21.99 17.98 22.13C18.69 22.35 19.34 22.32 19.85 22.24C20.42 22.16 21.6 21.53 21.85 20.84C22.1 20.15 22.1 19.56 22.02 19.44C21.95 19.31 21.75 19.24 21.46 19.16Z"
      fill="currentColor"
    />
  </svg>
);

export const WhatsAppFloatingMenu: React.FC<WhatsAppFloatingMenuProps> = ({
  isOpen,
  onToggle,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = React.useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsHovered(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen, onClose]);

  const showGreetingBubble = !isOpen && isHovered;

  return (
    <div
      ref={containerRef}
      id="kontak"
      className="no-print fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3"
    >
      {isOpen && (
        <div
          role="dialog"
          aria-label="Bantuan dan Narahubung Panitia WhatsApp"
          data-testid="whatsapp-contact-popover"
          className="w-80 max-w-[calc(100vw-2.5rem)] rounded-xl bg-[#FAF8F4] border border-[#E6DFD3] shadow-xl overflow-hidden"
        >
          <div className="bg-[#14362A] text-white px-4 py-3.5 flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium tracking-[0.12em] text-[#E7DEC8]">
                Narahubung {EVENT_INFO.churchName}
              </p>
              <h2 className="font-serif text-base font-semibold text-white mt-0.5">
                Butuh Bantuan Pendaftaran?
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup menu bantuan WhatsApp"
              className="p-1.5 rounded-lg text-[#E7DEC8] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-3.5 space-y-2.5">
            <p className="text-xs text-[#57534E] leading-relaxed px-0.5">
              Pilih narahubung panitia di bawah ini untuk langsung terhubung melalui WhatsApp atau telepon:
            </p>

            {CONTACT_PERSONS.map((person) => (
              <div
                key={person.name}
                className="bg-white border border-[#E6DFD3] rounded-lg p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="font-serif text-sm font-semibold text-[#1C1917] truncate">
                    {person.name}
                  </p>
                  <a
                    href={`tel:${person.phoneTel}`}
                    className="inline-flex items-center gap-1 font-mono text-xs text-[#57534E] hover:text-[#14362A] tabular-nums mt-0.5"
                  >
                    <Phone className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{person.phoneDisplay}</span>
                  </a>
                </div>

                <a
                  href={person.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#14362A] rounded-lg hover:bg-[#0E281F] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14362A]"
                >
                  <WhatsAppLogoIcon className="w-4 h-4" />
                  <span>Chat WA</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {showGreetingBubble && (
        <div
          role="tooltip"
          data-testid="whatsapp-greeting-bubble"
          className="hidden sm:block pointer-events-none relative bg-white text-[#44403C] border border-[#E6DFD3] rounded-xl px-4 py-2.5 text-xs font-medium leading-snug text-left shadow-md max-w-[205px]"
        >
          <span>Halo, kami siap membantu Anda.</span>
          <span
            aria-hidden="true"
            className="absolute -bottom-1.5 right-5 w-3 h-3 rotate-45 bg-white border-r border-b border-[#E6DFD3]"
          />
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setIsHovered(false);
          onToggle();
        }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch' && !isOpen) {
            setIsHovered(true);
          }
        }}
        onPointerLeave={() => setIsHovered(false)}
        data-testid="whatsapp-fab"
        aria-expanded={isOpen}
        aria-label={isOpen ? 'Tutup bantuan WhatsApp panitia' : 'Buka bantuan WhatsApp panitia'}
        className="touch-manipulation w-14 h-14 rounded-full bg-[#14362A] hover:bg-[#0E281F] text-white border-2 border-[#785927]/50 shadow-lg flex items-center justify-center transition-transform duration-150 sm:hover:scale-105 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14362A]"
      >
        {isOpen ? (
          <X className="w-6 h-6" aria-hidden="true" />
        ) : (
          <WhatsAppLogoIcon className="w-7 h-7" />
        )}
      </button>
    </div>
  );
};
