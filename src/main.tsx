import React from 'react';
import {createRoot} from 'react-dom/client';
import {CapacitorUpdater} from '@capgo/capacitor-updater';
import {createClient} from '@supabase/supabase-js';
import App from './App.tsx';
import './index.css';
import {verifySupabaseConnection} from './supabaseClient.ts';

// 1. Tell the native Android shell that the bundle booted safely
try {
  CapacitorUpdater.notifyAppReady();
} catch (err) {
  console.log('OTA notifyAppReady skipped on web:', err);
}

// 2. Check your free Supabase table for Over-The-Air (OTA) updates
const checkFreeOTAUpdate = async () => {
  try {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) return;

    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const currentVersion = localStorage.getItem('ota_version') || '1.0.0';

    const {data, error} = await supabase
      .from('app_updates')
      .select('version, zip_url')
      .eq('id', 1)
      .single();

    if (!error && data && data.zip_url && data.version !== currentVersion) {
      const bundle = await CapacitorUpdater.download({
        url: data.zip_url,
        version: data.version,
      });
      localStorage.setItem('ota_version', data.version);
      await CapacitorUpdater.set(bundle);
    }
  } catch (err) {
    console.log('OTA check skipped:', err);
  }
};

class AppErrorBoundary extends React.Component<
  {children: React.ReactNode},
  {hasError: boolean; errorMsg: string}
> {
  constructor(props: {children: React.ReactNode}) {
    super(props);
    this.state = {hasError: false, errorMsg: ''};
  }

  static getDerivedStateFromError(error: Error) {
    return {hasError: true, errorMsg: error?.message || 'Unexpected UI error'};
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.warn('[AppErrorBoundary] Recovered from runtime error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#0052FF] flex items-center justify-center p-6 text-black">
          <div className="max-w-md w-full rounded-[24px] bg-[#FFF9E6] border-[3px] border-black shadow-[5px_5px_0px_#000] p-6 space-y-4 text-center">
            <h2 className="font-condensed font-black text-2xl uppercase">
              CONNECTION OR VIEW RECOVERED
            </h2>
            <p className="text-sm font-semibold text-black/80">
              {this.state.errorMsg || 'A temporary network or rendering hiccup occurred.'}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({hasError: false, errorMsg: ''});
              }}
              className="w-full py-3 rounded-xl bg-[#FF5500] text-black border-2 border-black shadow-[3px_3px_0px_#000] font-condensed font-black text-base uppercase cursor-pointer"
            >
              RESUME APP
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Prevent benign Vite HMR WebSocket closed rejections in preview iframe
window.addEventListener('unhandledrejection', (event) => {
  const msg = String(event.reason?.message || event.reason || '');
  if (msg.includes('WebSocket closed without opened') || msg.includes('[vite]')) {
    event.preventDefault();
  }
});

// Tier 1: Google Maps Platform Quota & Auth Listener
(window as unknown as Record<string, unknown>).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origError = console.error;
console.error = (...args: unknown[]) => {
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('WebSocket closed without opened')) {
    return;
  }
  origError.apply(console, args);
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

window.addEventListener('load', () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore service worker registration errors in restricted preview frames
    });
  }
  void verifySupabaseConnection();
  void checkFreeOTAUpdate();
});

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);