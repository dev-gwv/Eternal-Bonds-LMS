import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { Cover } from '@/components/cards';
import { Card, Chip, Empty, ErrorState, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { durationLabel, longDate } from '@/lib/format';

/**
 * The member's packages. Only ones they own are listed, with no prices:
 * store rules (and BILLING_MODE=web_only) keep buying on the website.
 */
export default function PackagesScreen() {
  const router = useRouter();
  const q = useQuery({ queryKey: ['packages'], queryFn: api.packages });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const owned = q.data.filter((p) => p.owned);

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {owned.length === 0 ? (
        <Empty
          title="No packages yet"
          body="Course packages you have are listed here. Packages are managed on the Eternal Bonds website."
        />
      ) : (
        owned.map((p) => (
          <Card key={p.id} onPress={() => router.push({ pathname: '/package/[slug]', params: { slug: p.slug } })}>
            <Cover uri={p.coverUrl} height={130} />
            <T v="heading">{p.title}</T>
            <T v="small">
              {p.courseCount} {p.courseCount === 1 ? 'course' : 'courses'} · {p.lessonCount} lessons ·{' '}
              {durationLabel(p.durationMinutes)}
            </T>
            <Row>
              <Chip label={p.ownedUntil ? `Access until ${longDate(p.ownedUntil)}` : 'Lifetime access'} tone="green" />
            </Row>
          </Card>
        ))
      )}
    </Screen>
  );
}
