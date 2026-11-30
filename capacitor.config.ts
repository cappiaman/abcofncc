import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.abcofncc.expense',
  appName: 'ExpenseTracker',
  webDir: 'dist',
  server: {
    // Loads the live production deployment directly so the Android app
    // stays 100% in sync with the website automatically at all times!
    url: 'https://abcofncc.in',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
