import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';

import { Cover } from '@/components/cards';
import { Card, Chip, ErrorState, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { durationLabel, longDate, plain, count } from '@/lib/format';
import { colors, space } from '@/lib/theme';

export default function PackageScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const q = useQuery({ queryKey: ['package', slug], queryFn: () => api.package(slug) });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;

  return (
    <>
      <Stack.Screen options={{ title: p.title }} />
      <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
        <Cover uri={p.coverUrl} height={170} />
        <View style={{ gap: 6 }}>
          <T v="eyebrow">Package</T>
          <T v="display">{p.title}</T>
          <Row>
            {p.owned ? (
              <Chip label={p.ownedUntil ? `Access until ${longDate(p.ownedUntil)}` : 'Lifetime access'} tone="green" />
            ) : (
              <Chip label="Not in your account" tone="grey" />
            )}
          </Row>
        </View>
        {p.summaryMd ? <T v="body">{plain(p.summaryMd)}</T> : null}
        {!p.owned ? (
          <Card style={{ backgroundColor: colors.goldTint }}>
            <T v="small">Packages are managed on the Eternal Bonds website.</T>
          </Card>
        ) : null}
        <T v="heading">Courses in this package</T>
        {p.courses.map((c) => (
          <Card
            key={c.courseId}
            onPress={p.owned ? () => router.push({ pathname: '/course/[slug]', params: { slug: c.slug } }) : undefined}
          >
            <Row gap={space.md}>
              <View style={{ width: 96 }}>
                <Cover uri={c.coverUrl} height={60} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <T v="label">{c.title}</T>
                <T v="small">
                  {count(c.lessonCount, 'lesson')} · {durationLabel(c.durationMinutes)}
                  {c.instructorName ? ` · ${c.instructorName}` : ''}
                </T>
              </View>
            </Row>
          </Card>
        ))}
      </Screen>
    </>
  );
}
