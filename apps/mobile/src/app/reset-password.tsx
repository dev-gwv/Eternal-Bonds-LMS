import { useRouter } from 'expo-router';
import { useState } from 'react';

import { Button, Card, Field, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { MIN_PASSWORD_LENGTH, updatePassword } from '@/lib/supabase';
import { space } from '@/lib/theme';

/** Shown after a password-reset link: the member is signed in and must pick a new one. */
export default function ResetPassword() {
  const { setRecovering, signOut } = useSession();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    const { error: e } = await updatePassword(password);
    setBusy(false);
    if (e) return setError(e.message);
    setRecovering(false);
    router.replace('/');
  }

  return (
    <Screen contentStyle={{ gap: space.xl }}>
      <T v="title">Choose a new password</T>
      <Card style={{ gap: space.md }}>
        <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
        <Field label="Repeat it" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" error={error} onSubmitEditing={save} />
        <Button title="Save password" onPress={save} loading={busy} />
        <Button
          tone="ghost"
          title="Cancel and sign out"
          onPress={async () => {
            setRecovering(false);
            await signOut();
          }}
        />
      </Card>
    </Screen>
  );
}
