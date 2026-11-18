import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';

import { EventCard, WorkshopCard } from '@/components/cards';
import { Empty, ErrorState, Loading, Pill, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { space } from '@/lib/theme';

type Tab = 'workshops' | 'events' | 'past';

export default function EventsScreen() {
  const [tab, setTab] = useState<Tab>('workshops');
  const workshops = useQuery({
    queryKey: ['workshops', tab === 'past' ? 'completed' : 'upcoming'],
    queryFn: () => api.workshops(tab === 'past' ? 'completed' : 'upcoming'),
    enabled: tab !== 'events',
  });
  const events = useQuery({ queryKey: ['events'], queryFn: api.events, enabled: tab === 'events' });
  const q = tab === 'events' ? events : workshops;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Pill label="Workshops" active={tab === 'workshops'} onPress={() => setTab('workshops')} />
        <Pill label="Club events" active={tab === 'events'} onPress={() => setTab('events')} />
        <Pill label="Past workshops" active={tab === 'past'} onPress={() => setTab('past')} />
      </View>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : tab === 'events' ? (
        events.data && events.data.length > 0 ? (
          events.data.map((e) => <EventCard key={e.id} event={e} />)
        ) : (
          <Empty title="No events yet" body="Club meetups and Think Tank sessions appear here." />
        )
      ) : workshops.data && workshops.data.length > 0 ? (
        workshops.data.map((w) => <WorkshopCard key={w.id} workshop={w} />)
      ) : (
        <Empty title={tab === 'past' ? 'No past workshops' : 'No workshops scheduled'} />
      )}
    </Screen>
  );
}
