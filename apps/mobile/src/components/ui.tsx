import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type ScrollViewProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { colors, fonts, radius, shadow, space } from '@/lib/theme';

/* ── Text ──────────────────────────────────────────────────────────────── */

type Variant = 'display' | 'title' | 'heading' | 'body' | 'label' | 'small' | 'eyebrow' | 'stat';

const variants: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.3, color: colors.ink },
  title: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, color: colors.ink },
  heading: { fontFamily: fonts.uiBold, fontSize: 16, lineHeight: 22, color: colors.ink },
  body: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, color: colors.ink },
  label: { fontFamily: fonts.uiSemi, fontSize: 14, lineHeight: 20, color: colors.ink },
  small: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, color: colors.ink3 },
  eyebrow: {
    fontFamily: fonts.uiBold,
    fontSize: 11,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    color: colors.pinkInk,
  },
  stat: { fontFamily: fonts.display, fontSize: 28, letterSpacing: -0.2, color: colors.ink },
};

export function T({ v = 'body', style, ...rest }: TextProps & { v?: Variant }) {
  return <Text {...rest} style={[variants[v], style]} />;
}

/* ── Layout ────────────────────────────────────────────────────────────── */

export function Screen({
  children,
  refreshing,
  onRefresh,
  contentStyle,
  ...rest
}: ScrollViewProps & { refreshing?: boolean; onRefresh?: () => void; contentStyle?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.page }}
      contentContainerStyle={[{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl }, contentStyle]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={!!refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        ) : undefined
      }
      {...rest}
    >
      {children}
    </ScrollView>
  );
}

export function Card({
  children,
  style,
  onPress,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const body = <View style={[styles.card, style]}>{children}</View>;
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })} accessibilityRole="button">
      {body}
    </Pressable>
  );
}

export function Row({
  children,
  style,
  gap = space.sm,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  gap?: number;
}) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function SectionTitle({ eyebrow, title, right }: { eyebrow?: string; title: string; right?: ReactNode }) {
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
      <View style={{ flex: 1, gap: 2 }}>
        {eyebrow ? <T v="eyebrow">{eyebrow}</T> : null}
        <T v="title">{title}</T>
      </View>
      {right}
    </Row>
  );
}

/* ── Controls ──────────────────────────────────────────────────────────── */

type ButtonTone = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  title,
  tone = 'primary',
  loading,
  disabled,
  style,
  ...rest
}: Omit<PressableProps, 'style'> & {
  title: string;
  tone?: ButtonTone;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg = { primary: colors.accent, secondary: colors.panel, ghost: 'transparent', danger: colors.panel }[tone];
  const fg = { primary: '#fff', secondary: colors.ink, ghost: colors.pinkInk, danger: colors.red }[tone];
  const border = tone === 'secondary' || tone === 'danger' ? colors.hair : 'transparent';
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <T v="label" style={{ color: fg }}>
          {title}
        </T>
      )}
    </Pressable>
  );
}

export function Field({ label, error, ...rest }: TextInputProps & { label: string; error?: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      <T v="label">{label}</T>
      <TextInput
        placeholderTextColor={colors.ink4}
        style={[styles.input, error ? { borderColor: colors.red } : null]}
        {...rest}
      />
      {error ? (
        <T v="small" style={{ color: colors.red }}>
          {error}
        </T>
      ) : null}
    </View>
  );
}

type Tone = 'pink' | 'blue' | 'green' | 'gold' | 'grey';

export function Chip({ label, tone = 'pink' }: { label: string; tone?: Tone }) {
  const map: Record<Tone, readonly [string, string]> = {
    pink: [colors.pinkTint, colors.pinkStrong],
    blue: [colors.blueTint, colors.blueStrong],
    green: [colors.greenTint, colors.greenInk],
    gold: [colors.goldTint, colors.goldDeep],
    grey: [colors.soft, colors.ink2],
  };
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <T v="small" style={{ color: fg, fontFamily: fonts.uiSemi, fontSize: 12 }}>
        {label}
      </T>
    </View>
  );
}

export function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={[styles.pill, active ? { backgroundColor: colors.ink, borderColor: colors.ink } : null]}
    >
      <T v="label" style={{ color: active ? '#fff' : colors.ink2, fontSize: 13 }}>
        {label}
      </T>
    </Pressable>
  );
}

export function Progress({ value, color = colors.accent }: { value: number; color?: string }) {
  return (
    <View style={styles.track}>
      <View
        style={{
          width: `${Math.max(0, Math.min(100, value))}%`,
          height: '100%',
          backgroundColor: color,
          borderRadius: 99,
        }}
      />
    </View>
  );
}

export function Avatar({ initials, size = 36, tone = 'pink' }: { initials: string; size?: number; tone?: 'pink' | 'blue' }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tone === 'pink' ? colors.pinkTint : colors.blueTint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <T v="label" style={{ color: tone === 'pink' ? colors.pinkStrong : colors.blueStrong, fontSize: size * 0.36 }}>
        {initials}
      </T>
    </View>
  );
}

/* ── States ────────────────────────────────────────────────────────────── */

export function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.accent} size="large" />
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : 'Something went wrong';
  return (
    <View style={[styles.center, { gap: space.md }]}>
      <T v="heading">Could not load this</T>
      <T v="small" style={{ textAlign: 'center' }}>
        {msg}
      </T>
      {onRetry ? <Button title="Try again" tone="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <Card style={{ alignItems: 'center', gap: 6, paddingVertical: space.xl }}>
      <T v="heading">{title}</T>
      {body ? (
        <T v="small" style={{ textAlign: 'center' }}>
          {body}
        </T>
      ) : null}
    </Card>
  );
}

/** A labelled row in a settings-style list. */
export function ListRow({
  title,
  subtitle,
  right,
  onPress,
}: {
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [styles.listRow, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label">{title}</T>
        {subtitle ? <T v="small">{subtitle}</T> : null}
      </View>
      {right ?? (onPress ? <T v="heading" style={{ color: colors.ink4 }}>›</T> : null)}
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.panel,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.hair,
    padding: space.lg,
    gap: space.sm,
    ...shadow.md,
  },
  button: {
    minHeight: 46,
    paddingHorizontal: space.lg,
    borderRadius: radius.ctl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.hair,
    borderRadius: radius.ctl,
    paddingHorizontal: space.md,
    backgroundColor: colors.panel,
    fontFamily: fonts.ui,
    fontSize: 15,
    color: colors.ink,
  },
  chip: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start' },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hair,
    backgroundColor: colors.panel,
  },
  track: { height: 6, borderRadius: 99, backgroundColor: colors.track, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: colors.page },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hair,
  },
});
