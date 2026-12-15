import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';

import { NativeVideoPlayer, YouTubePlayer } from '@/components/players';
import { Button, Card, ErrorState, ListRow, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { clock, longDate, tierLabel } from '@/lib/format';
import { colors, space } from '@/lib/theme';

/** `lesson` is a lesson slug (from the course page) or id (from "continue learning"). */
export default function LessonScreen() {
  const { course: courseSlug, lesson: lessonKey } = useLocalSearchParams<{ course: string; lesson: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const course = useQuery({ queryKey: ['course', courseSlug], queryFn: () => api.course(courseSlug) });
  const all = course.data?.modules.flatMap((m) => m.lessons) ?? [];
  const current = all.find((l) => l.slug === lessonKey || l.id === lessonKey);
  const index = current ? all.indexOf(current) : -1;
  const next = index >= 0 ? all[index + 1] : undefined;
  const module = course.data?.modules.find((m) => m.lessons.some((l) => l.id === current?.id));
  const locked = Boolean(current?.locked);

  const playback = useQuery({
    queryKey: ['playback', current?.id],
    queryFn: () => api.playback(current!.id),
    enabled: Boolean(current) && !locked,
    // Tickets expire; never serve a stale one from cache.
    staleTime: 10 * 60_000,
    gcTime: 10 * 60_000,
  });

  const resources = useQuery({
    queryKey: ['resources', current?.id],
    queryFn: () => api.lessonResources(current!.id),
    enabled: Boolean(current) && !locked,
  });

  const save = useMutation({
    mutationFn: (v: { lessonId: string; positionSeconds: number; watchedSeconds: number; completed?: boolean }) =>
      api.saveProgress(v.lessonId, {
        positionSeconds: v.positionSeconds,
        watchedSeconds: v.watchedSeconds,
        completed: v.completed,
      }),
    // A position tick changes nothing on screen; only completion does.
    onSuccess: (_d, v) => {
      if (v.completed === undefined) return;
      void qc.invalidateQueries({ queryKey: ['course', courseSlug] });
      void qc.invalidateQueries({ queryKey: ['courses'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const lessonId = current?.id;
  const onProgress = useCallback(
    (positionSeconds: number, watchedSeconds: number) => {
      if (lessonId) save.mutate({ lessonId, positionSeconds, watchedSeconds });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessonId],
  );
  const onDuration = useCallback(
    (seconds: number) => {
      if (!current || current.durationSeconds > 0) return;
      void api.reportLessonDuration(current.id, seconds).catch(() => undefined);
    },
    [current],
  );
  const onEnded = useCallback(() => {
    if (!current || current.completed) return;
    save.mutate({ lessonId: current.id, positionSeconds: current.durationSeconds, watchedSeconds: 0, completed: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.completed]);

  if (course.isPending) return <Loading />;
  if (course.isError) return <ErrorState error={course.error} onRetry={() => course.refetch()} />;
  if (!current) return <ErrorState error={new Error('This lesson is not in the course any more.')} />;

  const marking = save.isPending && save.variables?.completed !== undefined;

  return (
    <>
      <Stack.Screen options={{ title: course.data.title }} />
      <Screen>
        {locked ? (
          <Card style={{ backgroundColor: colors.goldTint, alignItems: 'center', paddingVertical: space.xl }}>
            <Ionicons name="lock-closed" size={28} color={colors.goldDeep} />
            {module?.unlocksAt && Date.parse(module.unlocksAt) > Date.now() ? (
              <>
                <T v="heading">Opens {longDate(module.unlocksAt)}</T>
                <T v="small" style={{ textAlign: 'center' }}>
                  This module is released on a schedule. We will let you know when it opens.
                </T>
              </>
            ) : (
              <>
                <T v="heading">This lesson is locked</T>
                <T v="small" style={{ textAlign: 'center' }}>
                  It opens with the {tierLabel(course.data.minTier)} membership or a package that includes this course.
                  Memberships and packages are managed on the Eternal Bonds website.
                </T>
              </>
            )}
          </Card>
        ) : playback.isPending ? (
          <View style={{ aspectRatio: 16 / 9, backgroundColor: '#000', borderRadius: 14 }}>
            <Loading />
          </View>
        ) : playback.isError ? (
          <ErrorState error={playback.error} onRetry={() => playback.refetch()} />
        ) : playback.data.kind === 'youtube' ? (
          <YouTubePlayer
            key={current.id}
            videoId={playback.data.url}
            startAt={current.completed ? 0 : current.lastPositionSeconds}
            onProgress={onProgress}
            onDuration={onDuration}
            onEnded={onEnded}
          />
        ) : (
          <NativeVideoPlayer
            key={`${current.id}:${playback.data.url}`}
            url={playback.data.url}
            kind={playback.data.kind}
            startAt={current.completed ? 0 : current.lastPositionSeconds}
            onProgress={onProgress}
            onDuration={onDuration}
            onEnded={onEnded}
          />
        )}

        <View style={{ gap: 4 }}>
          <T v="eyebrow">
            Lesson {index + 1} of {all.length}
            {module ? ` · ${module.title}` : ''}
          </T>
          <T v="title">{current.title}</T>
          {current.durationSeconds ? <T v="small">{clock(current.durationSeconds)}</T> : null}
        </View>

        {!locked ? (
          <Row>
            <Button
              style={{ flex: 1 }}
              tone={current.completed ? 'secondary' : 'primary'}
              title={marking ? 'Saving…' : current.completed ? 'Completed ✓' : 'Mark complete'}
              disabled={marking}
              onPress={() =>
                save.mutate({
                  lessonId: current.id,
                  positionSeconds: current.lastPositionSeconds,
                  watchedSeconds: 0,
                  completed: !current.completed,
                })
              }
            />
            {next ? (
              <Button
                style={{ flex: 1 }}
                tone="secondary"
                title="Next lesson"
                disabled={next.locked}
                onPress={() =>
                  router.replace({ pathname: '/lesson/[course]/[lesson]', params: { course: courseSlug, lesson: next.slug } })
                }
              />
            ) : null}
          </Row>
        ) : null}

        {resources.data && resources.data.length > 0 ? (
          <Card style={{ gap: 0 }}>
            <T v="heading" style={{ marginBottom: space.sm }}>
              Resources
            </T>
            {resources.data.map((r) => (
              <ListRow
                key={r.id}
                title={r.title}
                subtitle={`${r.mime.split('/').pop()?.toUpperCase()} · ${Math.max(1, Math.round(r.sizeBytes / 1024))} KB`}
                onPress={() => void WebBrowser.openBrowserAsync(r.url)}
              />
            ))}
          </Card>
        ) : null}

        <Card style={{ gap: 0 }}>
          <T v="heading" style={{ marginBottom: space.sm }}>
            In this course
          </T>
          {all.map((l, i) => (
            <ListRow
              key={l.id}
              title={`${i + 1}. ${l.title}`}
              subtitle={l.locked ? 'Locked' : l.completed ? 'Completed' : l.durationSeconds ? clock(l.durationSeconds) : null}
              right={
                l.id === current.id ? (
                  <Ionicons name="play" size={16} color={colors.accent} />
                ) : l.completed ? (
                  <Ionicons name="checkmark-circle" size={18} color={colors.s1} />
                ) : undefined
              }
              onPress={
                l.id === current.id || l.locked
                  ? undefined
                  : () => router.replace({ pathname: '/lesson/[course]/[lesson]', params: { course: courseSlug, lesson: l.slug } })
              }
            />
          ))}
        </Card>
      </Screen>
    </>
  );
}
