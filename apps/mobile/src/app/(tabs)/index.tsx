import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { WorkshopCard } from '@/components/cards';
import { Avatar, Button, Card, Empty, ErrorState, Loading, Progress, Row, Screen, SectionTitle, T } from '@/components/ui';
import { api } from '@/lib/api';
import { durationLabel, count } from '@/lib/format';
import { colors, space } from '@/lib/theme';

export default function DashboardScreen() {
  const router = useRouter();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard });

  if (dash.isPending) return <Loading />;
  if (dash.isError) return <ErrorState error={dash.error} onRetry={() => dash.refetch()} />;

  const { stats, continueLearning, workshops, leaderboard } = dash.data;
  const firstName = me.data?.fullName.split(' ')[0];

  return (
    <Screen refreshing={dash.isRefetching} onRefresh={() => void Promise.all([dash.refetch(), me.refetch()])}>
      <View style={{ gap: 4 }}>
        <T v="eyebrow">Your club</T>
        <T v="display">{firstName ? `Welcome back, ${firstName}` : 'Welcome back'}</T>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        <Stat label="Lessons done" value={stats.lessonsCompleted} />
        <Stat label="Day streak" value={stats.streakDays} />
        <Stat label="Minutes, 30 days" value={stats.minutesLearned} />
        <Stat label="XP" value={stats.xp} sub={stats.rank ? `Rank #${stats.rank}` : undefined} />
      </View>

      <SectionTitle eyebrow="Pick up where you left off" title="Continue learning" />
      {continueLearning.length === 0 ? (
        <Empty title="Nothing in progress" body="Start a course and it will wait for you here." />
      ) : (
        continueLearning.slice(0, 3).map((c) => (
          <Card
            key={c.courseId}
            onPress={() =>
              c.lessonId
                ? // The lesson route takes a slug or an id; the resume item only has the id.
                  router.push({ pathname: '/lesson/[course]/[lesson]', params: { course: c.courseSlug, lesson: c.lessonId } })
                : router.push({ pathname: '/course/[slug]', params: { slug: c.courseSlug } })
            }
          >
            <T v="heading">{c.courseTitle}</T>
            {c.lessonTitle ? <T v="small">Next up: {c.lessonTitle}</T> : null}
            <Progress value={c.progress} />
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="small">
                {c.lessonsDone} of {count(c.lessonsTotal, 'lesson')}
              </T>
              {c.minutesLeft ? <T v="small">{durationLabel(c.minutesLeft)} left</T> : null}
            </Row>
          </Card>
        ))
      )}

      <SectionTitle eyebrow="Live with the club" title="Upcoming workshops" />
      {workshops.length === 0 ? (
        <Empty title="No workshops scheduled" body="New sessions show up here as soon as they are announced." />
      ) : (
        workshops.slice(0, 3).map((w) => <WorkshopCard key={w.id} workshop={w} />)
      )}

      {leaderboard.length > 0 ? (
        <>
          <SectionTitle eyebrow="This month" title="Leaderboard" />
          <Card style={{ gap: space.md }}>
            {leaderboard.slice(0, 5).map((r) => (
              <Row key={r.rank} gap={space.md}>
                <T v="label" style={{ width: 24, color: colors.ink3 }}>
                  {r.rank}
                </T>
                <Avatar initials={r.initials} size={32} tone={r.rank <= 3 ? 'pink' : 'blue'} />
                <T v="label" style={{ flex: 1 }} numberOfLines={1}>
                  {r.name}
                </T>
                <T v="small">{r.xp} XP</T>
              </Row>
            ))}
          </Card>
        </>
      ) : null}

      <Button tone="secondary" title="Browse all courses" onPress={() => router.push('/courses')} />
    </Screen>
  );
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <Card style={{ flexGrow: 1, flexBasis: '45%', gap: 2 }}>
      <T v="stat">{value.toLocaleString('en-IN')}</T>
      <T v="small">{label}</T>
      {sub ? (
        <T v="small" style={{ color: colors.pinkInk }}>
          {sub}
        </T>
      ) : null}
    </Card>
  );
}
