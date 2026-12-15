import type { ClubEvent, Course, Workshop } from '@ipc/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { Alert, View } from 'react-native';

import { Button, Card, Chip, Progress, Row, T } from '@/components/ui';
import { api } from '@/lib/api';
import { dayHeading, dayNumber, durationLabel, monthShort, plain, tierLabel, timeRange, count } from '@/lib/format';
import { colors, radius, space } from '@/lib/theme';

export function Cover({ uri, height = 150 }: { uri: string | null; height?: number }) {
  if (!uri) {
    // The web falls back to a brand gradient; a tinted block reads the same.
    return <View style={{ height, borderRadius: radius.ctl, backgroundColor: colors.pinkTint }} />;
  }
  return (
    <Image
      source={{ uri }}
      // Signed URLs change on every fetch; cache by path so they do not refetch.
      recyclingKey={uri.split('?')[0]}
      style={{ height, borderRadius: radius.ctl, backgroundColor: colors.soft }}
      contentFit="cover"
      transition={150}
    />
  );
}

export function CourseCard({ course, onPress }: { course: Course; onPress: () => void }) {
  const status =
    course.status === 'completed' ? (
      <Chip label="Completed" tone="green" />
    ) : course.status === 'ongoing' ? (
      <Chip label={`${course.progress}%`} tone="pink" />
    ) : null;
  return (
    <Card onPress={onPress}>
      <Cover uri={course.coverUrl} />
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="eyebrow">{course.category}</T>
        {status}
      </Row>
      <T v="heading">{course.title}</T>
      <T v="small">
        {count(course.lessonCount, 'lesson')} · {durationLabel(course.durationMinutes)}
        {course.instructorName ? ` · ${course.instructorName}` : ''}
        {course.minTier !== 'free' ? ` · ${tierLabel(course.minTier)}` : ''}
      </T>
      {course.status === 'ongoing' ? <Progress value={course.progress} /> : null}
    </Card>
  );
}

function DateBadge({ iso }: { iso: string }) {
  return (
    <View
      style={{
        width: 52,
        paddingVertical: 6,
        borderRadius: radius.ctl,
        backgroundColor: colors.pinkTint,
        alignItems: 'center',
      }}
    >
      <T v="eyebrow" style={{ fontSize: 10 }}>
        {monthShort(iso)}
      </T>
      <T v="title" style={{ color: colors.pinkDeep }}>
        {dayNumber(iso)}
      </T>
    </View>
  );
}

export function WorkshopCard({ workshop: w }: { workshop: Workshop }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api.setRegistration(w.id, !w.registered),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workshops'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => Alert.alert('Could not update', e.message),
  });
  const live = Date.parse(w.startsAt) - Date.now() < 15 * 60_000 && Date.parse(w.endsAt) > Date.now();
  return (
    <Card>
      <Row gap={space.md} style={{ alignItems: 'flex-start' }}>
        <DateBadge iso={w.startsAt} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="heading">{w.title}</T>
          <T v="small">
            {dayHeading(w.startsAt)} · {timeRange(w.startsAt, w.endsAt)}
          </T>
          <Row style={{ marginTop: 4 }}>
            <Chip label={w.platform === 'in_person' ? 'In person' : 'Zoom'} tone="blue" />
            {w.occurrence ? <Chip label={`Part ${w.occurrence.index} of ${w.occurrence.total}`} tone="grey" /> : null}
            {w.registered ? <Chip label="Registered" tone="green" /> : null}
          </Row>
        </View>
      </Row>
      <Row>
        {w.registered && w.joinUrl && live ? (
          <Button style={{ flex: 1 }} title="Join now" onPress={() => void WebBrowser.openBrowserAsync(w.joinUrl!)} />
        ) : null}
        {Date.parse(w.endsAt) > Date.now() ? (
          <Button
            style={{ flex: 1 }}
            tone={w.registered ? 'secondary' : 'primary'}
            title={w.registered ? 'Cancel registration' : 'Register'}
            loading={toggle.isPending}
            onPress={() => toggle.mutate()}
          />
        ) : null}
      </Row>
    </Card>
  );
}

export function EventCard({ event: e }: { event: ClubEvent }) {
  const qc = useQueryClient();
  const rsvp = useMutation({
    mutationFn: () => api.rsvpEvent(e.id, !e.rsvpd),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['events'] }),
    onError: (err) => Alert.alert('Could not update', err.message),
  });
  const upcoming = Date.parse(e.endsAt) > Date.now();
  return (
    <Card>
      <Row gap={space.md} style={{ alignItems: 'flex-start' }}>
        <DateBadge iso={e.startsAt} />
        <View style={{ flex: 1, gap: 2 }}>
          <T v="heading">{e.title}</T>
          <T v="small">
            {dayHeading(e.startsAt)} · {timeRange(e.startsAt, e.endsAt)}
          </T>
          <Row style={{ marginTop: 4, flexWrap: 'wrap' }}>
            {e.isFeaturedSession ? <Chip label="Think Tank session" tone="gold" /> : null}
            {e.rsvpCount > 0 ? <Chip label={`${e.rsvpCount} going`} tone="grey" /> : null}
            {e.rsvpd ? <Chip label="You are going" tone="green" /> : null}
          </Row>
        </View>
      </Row>
      {e.descriptionMd ? (
        <T v="small" numberOfLines={3}>
          {plain(e.descriptionMd)}
        </T>
      ) : null}
      {upcoming ? (
        <Row>
          {e.rsvpd && e.joinUrl ? (
            <Button style={{ flex: 1 }} title="Join link" onPress={() => void WebBrowser.openBrowserAsync(e.joinUrl!)} />
          ) : null}
          <Button
            style={{ flex: 1 }}
            tone={e.rsvpd ? 'secondary' : 'primary'}
            title={e.rsvpd ? 'Cancel RSVP' : 'RSVP'}
            loading={rsvp.isPending}
            onPress={() => rsvp.mutate()}
          />
        </Row>
      ) : null}
    </Card>
  );
}
