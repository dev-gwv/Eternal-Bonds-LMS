import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import { api } from '@/lib/api';
import { colors, fonts } from '@/lib/theme';

type Icon = ComponentProps<typeof Ionicons>['name'];

const icon =
  (name: Icon, active: Icon) =>
  ({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) => (
    <Ionicons name={focused ? active : name} color={color as string} size={size} />
  );

export default function TabLayout() {
  const feed = useQuery({ queryKey: ['notifications'], queryFn: api.notifications, refetchInterval: 60_000 });
  const unread = feed.data?.unread ?? 0;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.ink3,
        tabBarStyle: { backgroundColor: colors.panel, borderTopColor: colors.hair },
        tabBarLabelStyle: { fontFamily: fonts.uiSemi, fontSize: 11 },
        headerStyle: { backgroundColor: colors.page },
        headerShadowVisible: false,
        headerTitleStyle: { fontFamily: fonts.display, fontSize: 22, color: colors.ink },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="courses" options={{ title: 'Courses', tabBarIcon: icon('play-circle-outline', 'play-circle') }} />
      <Tabs.Screen name="community" options={{ title: 'Community', tabBarIcon: icon('chatbubbles-outline', 'chatbubbles') }} />
      <Tabs.Screen name="events" options={{ title: 'Events', tabBarIcon: icon('calendar-outline', 'calendar') }} />
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarIcon: icon('person-circle-outline', 'person-circle'),
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.accent, fontFamily: fonts.uiBold, fontSize: 10 },
        }}
      />
    </Tabs>
  );
}
