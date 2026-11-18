import type { NotificationPrefs } from '@ipc/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Alert, Switch, View } from 'react-native';

import { Button, Card, Chip, Field, ListRow, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { longDate, tierLabel } from '@/lib/format';
import { openOnWeb } from '@/lib/links';
import { pushSupported, registerForPush, type PushResult } from '@/lib/push';
import { useSession } from '@/lib/session';
import { MIN_PASSWORD_LENGTH, updatePassword } from '@/lib/supabase';
import { colors, space } from '@/lib/theme';

export default function SettingsScreen() {
  const { signOut } = useSession();
  return (
    <Screen>
      <MembershipCard />
      <NotificationsCard />
      <PasswordCard />
      <Card style={{ gap: 0 }}>
        <ListRow title="Terms and privacy" onPress={() => void openOnWeb('/legal')} />
        <ListRow title="App version" subtitle={Constants.expoConfig?.version ?? '1.0.0'} />
      </Card>
      <Button tone="secondary" title="Sign out" onPress={() => void signOut()} />
      <DeleteAccountCard />
    </Screen>
  );
}

/**
 * Store rules: the app does not sell memberships or packages. It shows what
 * the member has, and says where it is managed, with no link or button that
 * leads to a purchase (BILLING_MODE=web_only on the API).
 */
function MembershipCard() {
  const q = useQuery({ queryKey: ['membership'], queryFn: api.membership });
  const m = q.data;
  return (
    <Card style={{ gap: space.sm }}>
      <T v="eyebrow">Membership</T>
      {m ? (
        <>
          <Row style={{ justifyContent: 'space-between' }}>
            <T v="title">{tierLabel(m.tier)}</T>
            <Chip label={m.expiresAt ? `Renews or ends ${longDate(m.expiresAt)}` : 'No end date'} tone={m.tier === 'free' ? 'grey' : 'gold'} />
          </Row>
          {m.orders.filter((o) => o.status === 'paid').slice(0, 3).map((o) => (
            <T key={o.id} v="small">
              {o.planName} · {longDate(o.createdAt)}
            </T>
          ))}
        </>
      ) : (
        <T v="small">{q.isError ? 'Could not load your membership.' : 'Loading…'}</T>
      )}
      <T v="small">
        Memberships and course packages are managed on the Eternal Bonds website. They cannot be bought or changed in
        the app.
      </T>
    </Card>
  );
}

function NotificationsCard() {
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ['prefs'], queryFn: api.prefs });
  const [push, setPush] = useState<PushResult | null>(null);
  const update = useMutation({
    mutationFn: (patch: Partial<NotificationPrefs>) => api.updatePrefs(patch),
    onSuccess: (p) => qc.setQueryData(['prefs'], p),
    onError: (e) => Alert.alert('Could not save', e.message),
  });
  const p = prefs.data;
  const toggle = (key: 'push' | 'inApp' | 'emailDigest' | 'emailActivity', label: string, hint?: string) =>
    p ? (
      <Row style={{ paddingVertical: space.sm }} key={key}>
        <View style={{ flex: 1 }}>
          <T v="label">{label}</T>
          {hint ? <T v="small">{hint}</T> : null}
        </View>
        <Switch
          value={p[key]}
          onValueChange={(v) => update.mutate({ [key]: v })}
          trackColor={{ true: colors.pink, false: colors.hair }}
          thumbColor={p[key] ? colors.accent : '#fff'}
        />
      </Row>
    ) : null;

  return (
    <Card style={{ gap: 0 }}>
      <T v="eyebrow" style={{ marginBottom: space.sm }}>
        Notifications
      </T>
      {toggle('push', 'Push notifications', p ? `Quiet hours ${p.quietFrom}–${p.quietTo}` : undefined)}
      {toggle('inApp', 'In the app')}
      {toggle('emailActivity', 'Email: replies and likes')}
      {toggle('emailDigest', 'Email: weekly digest')}
      {pushSupported() ? (
        <View style={{ marginTop: space.sm, gap: 4 }}>
          <Button
            tone="secondary"
            title="Re-register this phone for push"
            onPress={async () => setPush(await registerForPush())}
          />
          {push ? (
            <T v="small">
              {
                {
                  registered: 'This phone will receive push notifications.',
                  denied: 'Notifications are turned off for this app in your phone settings.',
                  unsupported: 'Push is not available in this build.',
                  failed: 'Registration failed. Check your connection and try again.',
                }[push]
              }
            </T>
          ) : null}
        </View>
      ) : (
        <T v="small" style={{ marginTop: space.sm }}>
          Push is not available in this build (Expo Go, an emulator without Google Play, or iOS before Firebase is set up).
        </T>
      )}
    </Card>
  );
}

function PasswordCard() {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card style={{ gap: space.md }}>
      <T v="eyebrow">Password</T>
      <Field
        label="New password"
        value={pw}
        onChangeText={(v) => {
          setPw(v);
          setMsg(null);
        }}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      {msg ? <T v="small">{msg}</T> : null}
      <Button
        tone="secondary"
        title="Set password"
        loading={busy}
        disabled={pw.length < MIN_PASSWORD_LENGTH}
        onPress={async () => {
          setBusy(true);
          const { error } = await updatePassword(pw);
          setBusy(false);
          setPw('');
          setMsg(error ? error.message : 'Password saved. Use it next time you sign in.');
        }}
      />
    </Card>
  );
}

function DeleteAccountCard() {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ['deletion'], queryFn: api.deletionState });
  const schedule = useMutation({
    mutationFn: () => api.scheduleDeletion('Requested in the mobile app'),
    onSuccess: (s) => qc.setQueryData(['deletion'], s),
    onError: (e) => Alert.alert('Could not schedule deletion', e.message),
  });
  const cancel = useMutation({
    mutationFn: api.cancelDeletion,
    onSuccess: (s) => qc.setQueryData(['deletion'], s),
  });

  if (state.data?.scheduled) {
    return (
      <Card style={{ borderColor: colors.red }}>
        <T v="label">Your account is scheduled for deletion</T>
        <T v="small">
          {state.data.purgeAt ? `Everything is erased on ${longDate(state.data.purgeAt)}.` : ''} You can change your mind until then.
        </T>
        <Button tone="secondary" title="Keep my account" loading={cancel.isPending} onPress={() => cancel.mutate()} />
      </Card>
    );
  }
  return (
    <Button
      tone="danger"
      title="Delete my account"
      loading={schedule.isPending}
      onPress={() =>
        Alert.alert(
          'Delete your account?',
          'Your account and data are erased after 30 days. You can cancel any time before then. Posts you wrote stay, without your name.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => schedule.mutate() },
          ],
        )
      }
    />
  );
}
