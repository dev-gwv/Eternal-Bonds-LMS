import { Image } from 'expo-image';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';

import { Button, Card, Field, Row, Screen, T } from '@/components/ui';
import { authConfigured } from '@/lib/env';
import { sendMagicLink, sendPasswordReset, signInWithGoogle, signInWithPassword } from '@/lib/supabase';
import { colors, space } from '@/lib/theme';

type Mode = 'password' | 'link' | 'reset';

export default function SignIn() {
  const [mode, setMode] = useState<Mode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<null | 'submit' | 'google'>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const validEmail = /^\S+@\S+\.\S+$/.test(email.trim());

  async function submit() {
    setError(null);
    setSent(null);
    if (!validEmail) return setError('Enter the email you joined with.');
    setBusy('submit');
    try {
      if (mode === 'password') {
        const { error: e } = await signInWithPassword(email, password);
        // Supabase says "Invalid login credentials" for both a wrong password
        // and an unknown email, which is the right thing not to leak.
        if (e) setError(e.message);
      } else if (mode === 'link') {
        const { error: e } = await sendMagicLink(email);
        if (e) setError(e.message);
        else setSent('Check your inbox: we sent a sign-in link. Open it on this phone.');
      } else {
        const { error: e } = await sendPasswordReset(email);
        if (e) setError(e.message);
        else setSent('If that email has an account, a reset link is on its way. Open it on this phone.');
      }
    } finally {
      setBusy(null);
    }
  }

  async function google() {
    setError(null);
    setBusy('google');
    try {
      const { error: e } = await signInWithGoogle();
      if (e) setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen contentStyle={{ paddingTop: 72, gap: space.xl }}>
        <View style={{ alignItems: 'center', gap: space.sm }}>
          <Image source={require('@/assets/images/logo.png')} style={{ width: 64, height: 64 }} contentFit="contain" />
          <T v="eyebrow">Members&apos; club</T>
          <T v="display" style={{ textAlign: 'center' }}>
            Eternal Bonds
          </T>
          <T v="small" style={{ textAlign: 'center', maxWidth: 280 }}>
            Sign in with the account you use on the website.
          </T>
        </View>

        {!authConfigured ? (
          <Card style={{ backgroundColor: colors.yellowTint }}>
            <T v="label">Sign-in is not configured</T>
            <T v="small">Copy apps/mobile/.env.example to .env and restart Expo.</T>
          </Card>
        ) : null}

        <Card style={{ gap: space.md }}>
          <T v="heading">
            {mode === 'password' ? 'Sign in' : mode === 'link' ? 'Email me a sign-in link' : 'Reset your password'}
          </T>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            placeholder="you@example.com"
            returnKeyType={mode === 'password' ? 'next' : 'send'}
            onSubmitEditing={mode === 'password' ? undefined : submit}
          />
          {mode === 'password' ? (
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
          ) : null}
          {error ? (
            <T v="small" style={{ color: colors.red }} accessibilityLiveRegion="polite">
              {error}
            </T>
          ) : null}
          {sent ? (
            <T v="small" style={{ color: colors.greenInk }} accessibilityLiveRegion="polite">
              {sent}
            </T>
          ) : null}
          <Button
            title={mode === 'password' ? 'Sign in' : mode === 'link' ? 'Send link' : 'Send reset link'}
            onPress={submit}
            loading={busy === 'submit'}
            disabled={!email || (mode === 'password' && !password)}
          />
          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            {mode !== 'password' ? (
              <Button tone="ghost" title="Use my password" onPress={() => setMode('password')} />
            ) : (
              <Button tone="ghost" title="Forgot password?" onPress={() => setMode('reset')} />
            )}
            {mode !== 'link' ? <Button tone="ghost" title="Email me a link" onPress={() => setMode('link')} /> : null}
          </Row>
        </Card>

        {/* iOS: App Store guideline 4.8 requires Sign in with Apple beside any
            third-party login, so Google is Android-only until that is added. */}
        {Platform.OS !== 'ios' ? (
          <Button tone="secondary" title="Continue with Google" onPress={google} loading={busy === 'google'} />
        ) : null}

        <T v="small" style={{ textAlign: 'center' }}>
          New here? Membership is by invitation and is set up on the website.
        </T>
      </Screen>
    </KeyboardAvoidingView>
  );
}
