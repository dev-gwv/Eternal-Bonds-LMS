import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { Button, Card, Empty, ErrorState, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { appHref, openOnWeb } from '@/lib/links';
import { colors, space } from '@/lib/theme';

export default function NotificationsScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const feed = useQuery({ queryKey: ['notifications'], queryFn: api.notifications });
  const read = useMutation({
    mutationFn: (id?: string) => api.markNotificationsRead(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unread = feed.data?.unread ?? 0;
  useEffect(() => {
    void Notifications.setBadgeCountAsync(unread).catch(() => undefined);
  }, [unread]);

  if (feed.isPending) return <Loading />;
  if (feed.isError) return <ErrorState error={feed.error} onRetry={() => feed.refetch()} />;

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            unread > 0 ? <Button tone="ghost" title="Mark all read" onPress={() => read.mutate(undefined)} /> : null,
        }}
      />
      <Screen refreshing={feed.isRefetching} onRefresh={() => void feed.refetch()}>
        {feed.data.items.length === 0 ? (
          <Empty title="You are all caught up" body="Replies, workshop reminders and club news land here." />
        ) : (
          feed.data.items.map((n) => (
            <Card
              key={n.id}
              style={!n.read ? { borderColor: colors.pink, backgroundColor: colors.softer } : undefined}
              onPress={() => {
                if (!n.read) read.mutate(n.id);
                const href = appHref(n.link);
                if (href) router.push(href);
                else if (n.link) void openOnWeb(n.link);
              }}
            >
              <Row style={{ alignItems: 'flex-start' }} gap={space.md}>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    marginTop: 7,
                    backgroundColor: n.read ? 'transparent' : colors.accent,
                  }}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="label">{n.title}</T>
                  {n.body ? <T v="small">{n.body}</T> : null}
                </View>
                <T v="small">{relativeTime(n.createdAt)}</T>
              </Row>
            </Card>
          ))
        )}
      </Screen>
    </>
  );
}
