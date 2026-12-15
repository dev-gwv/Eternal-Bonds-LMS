import Ionicons from '@expo/vector-icons/Ionicons';
import type { Lesson } from '@ipc/contracts';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Cover } from '@/components/cards';
import { Button, Card, Chip, ErrorState, Loading, Progress, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { clock, durationLabel, longDate, plain, tierLabel, count } from '@/lib/format';
import { colors, space } from '@/lib/theme';

export default function CourseScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const q = useQuery({ queryKey: ['course', slug], queryFn: () => api.course(slug) });
  const lockedOut = !!q.data && q.data.modules.every((m) => m.lessons.every((l) => l.locked));
  // A course can open through a package instead of (or as well as) a tier.
  const viaPackages = useQuery({
    queryKey: ['packages-for-course', slug],
    queryFn: () => api.packagesForCourse(slug),
    enabled: lockedOut,
  });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const course = q.data;

  const lessons = course.modules.flatMap((m) => m.lessons);
  const next =
    lessons.find((l) => !l.locked && !l.completed && l.lastPositionSeconds > 0) ??
    lessons.find((l) => !l.locked && !l.completed) ??
    lessons.find((l) => !l.locked);

  const open = (l: Lesson) =>
    router.push({ pathname: '/lesson/[course]/[lesson]', params: { course: course.slug, lesson: l.slug } });

  return (
    <>
      <Stack.Screen options={{ title: course.title }} />
      <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
        <Cover uri={course.coverUrl} height={190} />
        <View style={{ gap: 6 }}>
          <T v="eyebrow">{course.category}</T>
          <T v="display">{course.title}</T>
          <T v="small">
            {count(course.lessonCount, 'lesson')} · {durationLabel(course.durationMinutes)} · {course.level}
            {course.instructorName ? ` · ${course.instructorName}` : ''}
          </T>
        </View>
        {course.progress > 0 ? (
          <View style={{ gap: 6 }}>
            <Progress value={course.progress} />
            <T v="small">{course.progress}% complete</T>
          </View>
        ) : null}
        {next ? (
          <Button
            title={next.lastPositionSeconds > 0 ? `Resume: ${next.title}` : course.progress > 0 ? `Continue: ${next.title}` : 'Start course'}
            onPress={() => open(next)}
          />
        ) : (
          <Card style={{ backgroundColor: colors.goldTint }}>
            {viaPackages.data && viaPackages.data.length > 0 ? (
              <T v="label">
                This course is part of {viaPackages.data.map((p) => p.title).join(', ')}
                {course.minTier !== 'free' ? ` or the ${tierLabel(course.minTier)} membership` : ''}
              </T>
            ) : (
              <T v="label">This course needs the {tierLabel(course.minTier)} membership</T>
            )}
            <T v="small">Memberships and packages are managed on the Eternal Bonds website.</T>
          </Card>
        )}
        {course.summaryMd ? <T v="body">{plain(course.summaryMd)}</T> : null}

        {course.modules.map((m, i) => (
          <Card key={m.id} style={{ gap: 0, paddingVertical: space.sm }}>
            <Row style={{ justifyContent: 'space-between', paddingVertical: space.sm }}>
              <T v="heading" style={{ flex: 1 }}>
                {i + 1}. {m.title}
              </T>
              {m.unlocksAt && Date.parse(m.unlocksAt) > Date.now() ? (
                <Chip label={`Opens ${longDate(m.unlocksAt)}`} tone="gold" />
              ) : null}
            </Row>
            {m.lessons.map((l) => (
              <LessonRow key={l.id} lesson={l} onPress={() => open(l)} />
            ))}
          </Card>
        ))}
      </Screen>
    </>
  );
}

function LessonRow({ lesson: l, onPress }: { lesson: Lesson; onPress: () => void }) {
  const iconName = l.completed ? 'checkmark-circle' : l.locked ? 'lock-closed' : 'play-circle-outline';
  const iconColor = l.completed ? colors.s1 : l.locked ? colors.ink4 : colors.pinkInk;
  return (
    <Pressable
      onPress={onPress}
      disabled={l.locked}
      accessibilityRole="button"
      accessibilityState={{ disabled: l.locked }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        borderTopWidth: 1,
        borderTopColor: colors.rule,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Ionicons name={iconName} size={22} color={iconColor} />
      <View style={{ flex: 1 }}>
        <T v="label" style={{ color: l.locked ? colors.ink3 : colors.ink }}>
          {l.title}
        </T>
        <T v="small">
          {l.durationSeconds ? clock(l.durationSeconds) : 'Lesson'}
          {l.lastPositionSeconds > 0 && !l.completed ? ` · stopped at ${clock(l.lastPositionSeconds)}` : ''}
        </T>
      </View>
      {l.isPreview && !l.completed ? <Chip label="Free" tone="blue" /> : null}
    </Pressable>
  );
}
