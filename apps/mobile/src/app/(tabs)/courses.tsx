import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { CourseCard } from '@/components/cards';
import { Empty, ErrorState, Loading, Pill, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { space } from '@/lib/theme';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'ongoing', label: 'In progress' },
  { key: 'not_started', label: 'Not started' },
  { key: 'completed', label: 'Completed' },
] as const;

export default function CoursesScreen() {
  const router = useRouter();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const q = useQuery({ queryKey: ['courses'], queryFn: api.courses });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const courses = filter === 'all' ? q.data : q.data.filter((c) => c.status === filter);

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {FILTERS.map((f) => (
          <Pill key={f.key} label={f.label} active={filter === f.key} onPress={() => setFilter(f.key)} />
        ))}
      </ScrollView>
      {courses.length === 0 ? (
        <Empty title="No courses here yet" />
      ) : (
        courses.map((c) => (
          <CourseCard
            key={c.id}
            course={c}
            onPress={() => router.push({ pathname: '/course/[slug]', params: { slug: c.slug } })}
          />
        ))
      )}
    </Screen>
  );
}
