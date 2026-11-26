import type { CapacitorConfig } from '@capacitor/cli';
import '@capgo/capacitor-updater';

const config: CapacitorConfig = {
  appId: 'com.blindsync.app',
  appName: 'BlindSync',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: true,
      updateUrl: "https://raw.githubusercontent.com/siddarth-sadwik/blindsyncmain/main/version.json",
    },
  },
};

export default config;

