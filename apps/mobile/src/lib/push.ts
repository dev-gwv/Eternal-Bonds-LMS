import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { api } from './api';
import { secureStorage } from './secure-storage';

/**
 * Push goes through FCM HTTP v1 on the server (services/worker/src/delivery/push.ts),
 * which needs an *FCM registration token*.
 *
 * - Android: `getDevicePushTokenAsync()` returns exactly that, once
 *   google-services.json is in the build.
 * - iOS: it returns a raw APNs token, which FCM v1 will not accept. Until the
 *   Firebase iOS SDK is added (README → "Push on iOS"), iOS does not register.
 * - Expo Go has no remote push since SDK 53, so it is skipped there too.
 */
const LAST_TOKEN = 'eb.push.token';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export const pushSupported = () =>
  Device.isDevice &&
  Platform.OS === 'android' &&
  Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

export type PushResult = 'registered' | 'denied' | 'unsupported' | 'failed';

/** Ask (once), fetch the FCM token and hand it to the API. Safe to call on every launch. */
export async function registerForPush(): Promise<PushResult> {
  if (!pushSupported()) return 'unsupported';
  try {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Club updates',
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: '#c13b74',
    });
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return 'denied';

    const { data } = await Notifications.getDevicePushTokenAsync();
    const token = String(data);
    await api.registerPushToken({ token, platform: 'android' });
    await secureStorage.setItem(LAST_TOKEN, token);
    return 'registered';
  } catch (e) {
    console.warn('[push] registration failed', e);
    return 'failed';
  }
}

/** On sign-out, so the next person on this phone does not get the last one's pushes. */
export async function unregisterPush() {
  const token = await secureStorage.getItem(LAST_TOKEN);
  if (!token) return;
  await api.revokePushToken(token).catch(() => undefined);
  await secureStorage.removeItem(LAST_TOKEN);
}
