import { useEffect, useState } from 'react';
import { EVENT_INFO, ServiceId } from './constants/eventConfig';
import {
  getDefaultQuotas,
  subscribeServiceQuotas,
} from './services/registrationService';
import { RegistrationRecord, ServiceQuotaState } from './utils/registrationValidation';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { RegistrationForm } from './components/RegistrationForm';
import { TicketConfirmation } from './components/TicketConfirmation';
import { WhatsAppFloatingMenu } from './components/WhatsAppFloatingMenu';
import { AdminDashboard } from './components/AdminDashboard';

export default function App() {
  const [activeView, setActiveView] = useState<'public' | 'admin'>('public');
  const [quotas, setQuotas] = useState<Record<ServiceId, ServiceQuotaState>>(getDefaultQuotas);
  const [selectedServiceId, setSelectedServiceId] = useState<ServiceId | ''>('');
  const [confirmedTicket, setConfirmedTicket] = useState<RegistrationRecord | null>(null);
  const [contactWidgetOpen, setContactWidgetOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeServiceQuotas((nextQuotas) => {
      setQuotas(nextQuotas);
    });
    return () => unsubscribe();
  }, []);

  const scrollToRegistration = () => {
    setActiveView('public');
    requestAnimationFrame(() => {
      const target = document.getElementById('pendaftaran');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleSelectServiceAndScroll = (serviceId: ServiceId) => {
    setSelectedServiceId(serviceId);
    setConfirmedTicket(null);
    scrollToRegistration();
  };

  const handleRegistrationSuccess = (record: RegistrationRecord) => {
    setConfirmedTicket(record);
    requestAnimationFrame(() => {
      const target = document.getElementById('pendaftaran');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleRegisterAnother = () => {
    setConfirmedTicket(null);
    setSelectedServiceId('');
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAF8F4] text-[#1C1917]">
        <Header
          activeView={activeView}
          onGoHome={() => setActiveView('public')}
          onJumpToRegister={scrollToRegistration}
          onOpenContact={() => setContactWidgetOpen(true)}
        />

        <main className="flex-1">
          {activeView === 'admin' ? (
            <AdminDashboard quotas={quotas} />
          ) : (
            <>
              <HeroSection
                quotas={quotas}
                selectedServiceId={selectedServiceId}
                onSelectServiceAndScroll={handleSelectServiceAndScroll}
                onJumpToRegister={scrollToRegistration}
              />

              {confirmedTicket ? (
                <TicketConfirmation
                  record={confirmedTicket}
                  onRegisterAnother={handleRegisterAnother}
                />
              ) : (
                <RegistrationForm
                  quotas={quotas}
                  selectedServiceId={selectedServiceId}
                  onServiceChange={(sid) => setSelectedServiceId(sid)}
                  onSuccess={handleRegistrationSuccess}
                />
              )}
            </>
          )}
        </main>

        <WhatsAppFloatingMenu
          isOpen={contactWidgetOpen}
          onToggle={() => setContactWidgetOpen((prev) => !prev)}
          onClose={() => setContactWidgetOpen(false)}
        />

        <footer className="no-print border-t border-[#E6DFD3] bg-[#F3EFE8]/60">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#78716C]">
            <p>
              © 2026 {EVENT_INFO.churchName} · {EVENT_INFO.venueDisplay}
            </p>
            <div className="flex items-center gap-6">
              <a href="#jadwal" onClick={() => setActiveView('public')} className="hover:text-[#14362A] transition-colors">
                Jadwal Ibadah
              </a>
              <a href="#ketentuan" onClick={() => setActiveView('public')} className="hover:text-[#14362A] transition-colors">
                Ketentuan
              </a>
              <button
                type="button"
                onClick={() => {
                  setActiveView(activeView === 'admin' ? 'public' : 'admin');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="font-medium text-[#14362A] hover:underline underline-offset-4 cursor-pointer"
              >
                {activeView === 'admin' ? 'Halaman Pendaftaran' : 'Portal Panitia'}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </ErrorBoundary>
  );
}
