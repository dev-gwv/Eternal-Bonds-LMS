/// <reference types="node" />
import { existsSync } from 'node:fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * One config for Expo Go, dev builds and store builds.
 *
 * Firebase files are optional: without them the app still builds and runs
 * (push registration is skipped). EAS injects them from file environment
 * variables, so they never live in git — see README → "Push".
 */
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON ?? (existsSync('./google-services.json') ? './google-services.json' : undefined);
const googleServicesPlist =
  process.env.GOOGLE_SERVICES_PLIST ?? (existsSync('./GoogleService-Info.plist') ? './GoogleService-Info.plist' : undefined);

const APP_ID = 'club.eternalbuds.app';

/** Paste the id `eas init` prints here (or set EAS_PROJECT_ID). README → step 3. */
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID ?? '';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Eternal Bonds',
  slug: 'eternal-bonds',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'eternalbonds',
  userInterfaceStyle: 'light',
  backgroundColor: '#f7f5f8',
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: true,
    googleServicesFile: googleServicesPlist,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      UIBackgroundModes: ['remote-notification'],
    },
  },
  android: {
    package: APP_ID,
    googleServicesFile,
    adaptiveIcon: {
      backgroundColor: '#fcebf2',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: { favicon: './assets/images/favicon.png' },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-video',
    'expo-sharing',
    'expo-web-browser',
    [
      'expo-splash-screen',
      { backgroundColor: '#f7f5f8', image: './assets/images/splash-icon.png', imageWidth: 120 },
    ],
    ['expo-notifications', { color: '#c13b74', defaultChannel: 'default' }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: {
    // Ties builds, push credentials and updates to the Expo project.
    eas: EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : undefined,
  },
});
