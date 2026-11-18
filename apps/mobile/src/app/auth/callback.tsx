import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Loading, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { sessionFromUrl } from '@/lib/supabase';
import { colors, space } from '@/lib/theme';

/**
 * Where email links (magic link, password reset) and Google sign-in land:
 * `eternalbonds://auth/callback?code=…` (or `exp://…/--/auth/callback` in Expo Go).
 */
export default function AuthCallback() {
  const url = Linking.useLinkingURL();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { setRecovering } = useSession();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void sessionFromUrl(url).then(({ session, error: e }) => {
      if (cancelled) return;
      if (e) return setError(e);
      if (session && next === 'reset') setRecovering(true);
      router.replace(session ? (next === 'reset' ? '/reset-password' : '/') : '/sign-in');
    });
    return () => {
      cancelled = true;
    };
  }, [url, next, router, setRecovering]);

  if (!error) return <Loading />;
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: space.xl, gap: space.md, backgroundColor: colors.page }}>
      <T v="title">That link did not work</T>
      <T v="small">{error}. Links expire after an hour and work once, on the phone that asked for them.</T>
      <Button title="Back to sign in" onPress={() => router.replace('/sign-in')} />
    </View>
  );
}
