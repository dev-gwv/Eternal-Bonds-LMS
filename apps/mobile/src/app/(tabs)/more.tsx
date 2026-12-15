import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar, Card, Chip, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { tierLabel } from '@/lib/format';
import { colors, space } from '@/lib/theme';

type Item = { title: string; href: Href; icon: ComponentProps<typeof Ionicons>['name']; badge?: number };

export default function MoreScreen() {
  const router = useRouter();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const feed = useQuery({ queryKey: ['notifications'], queryFn: api.notifications });

  const items: Item[] = [
    { title: 'Notifications', href: '/notifications', icon: 'notifications-outline', badge: feed.data?.unread },
    { title: 'My packages', href: '/packages', icon: 'albums-outline' },
    { title: 'Library', href: '/library', icon: 'folder-open-outline' },
    { title: 'Profile', href: '/profile', icon: 'person-outline' },
    { title: 'Settings', href: '/settings', icon: 'settings-outline' },
  ];

  return (
    <Screen>
      {me.data ? (
        <Card onPress={() => router.push('/profile')}>
          <Row gap={space.md}>
            <Avatar initials={me.data.initials} size={52} />
            <View style={{ flex: 1, gap: 2 }}>
              <T v="heading">{me.data.fullName}</T>
              <T v="small">{me.data.email}</T>
            </View>
            <Chip label={tierLabel(me.data.tier)} tone={me.data.tier === 'free' ? 'grey' : 'gold'} />
          </Row>
        </Card>
      ) : null}
      <Card style={{ gap: 0, paddingVertical: space.xs }}>
        {items.map((it, i) => (
          <Pressable
            key={it.title}
            onPress={() => router.push(it.href)}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              paddingVertical: space.md,
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: colors.rule,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Ionicons name={it.icon} size={22} color={colors.pinkInk} />
            <T v="label" style={{ flex: 1 }}>
              {it.title}
            </T>
            {it.badge ? <Chip label={String(it.badge)} tone="pink" /> : null}
            <Ionicons name="chevron-forward" size={18} color={colors.ink4} />
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
}
