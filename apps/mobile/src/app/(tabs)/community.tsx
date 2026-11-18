import { CreatePost } from '@ipc/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, TextInput } from 'react-native';

import { PostCard } from '@/components/post-card';
import { Button, Card, Empty, ErrorState, Loading, Pill, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { colors, fonts, space } from '@/lib/theme';

export default function CommunityScreen() {
  const [channel, setChannel] = useState<string | undefined>(undefined);
  const channels = useQuery({ queryKey: ['channels'], queryFn: api.channels });
  const posts = useQuery({ queryKey: ['posts', channel ?? 'all'], queryFn: () => api.posts(channel) });

  return (
    <Screen
      refreshing={posts.isRefetching}
      onRefresh={() => void Promise.all([posts.refetch(), channels.refetch()])}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        <Pill label="All" active={!channel} onPress={() => setChannel(undefined)} />
        {channels.data?.map((c) => (
          <Pill
            key={c.id}
            label={c.unread > 0 ? `${c.name} · ${c.unread}` : c.name}
            active={channel === c.slug}
            onPress={() => setChannel(c.slug)}
          />
        ))}
      </ScrollView>

      {channel ? <Composer channel={channel} /> : (
        <T v="small">Pick a channel to post in it.</T>
      )}

      {posts.isPending ? (
        <Loading />
      ) : posts.isError ? (
        <ErrorState error={posts.error} onRetry={() => posts.refetch()} />
      ) : posts.data.length === 0 ? (
        <Empty title="No posts yet" body="Be the first to start a conversation." />
      ) : (
        posts.data.map((p) => <PostCard key={p.id} post={p} />)
      )}
    </Screen>
  );
}

function Composer({ channel }: { channel: string }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: api.createPost,
    onSuccess: () => {
      setBody('');
      void qc.invalidateQueries({ queryKey: ['posts'] });
    },
    onError: (e) => setError(e.message),
  });
  const submit = () => {
    setError(null);
    const parsed = CreatePost.safeParse({ channelSlug: channel, bodyMd: body });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check your post');
    create.mutate(parsed.data);
  };
  return (
    <Card style={{ gap: space.md }}>
      <TextInput
        value={body}
        onChangeText={setBody}
        placeholder="Share something with the club…"
        placeholderTextColor={colors.ink4}
        multiline
        maxLength={4000}
        style={{
          minHeight: 72,
          fontFamily: fonts.ui,
          fontSize: 15,
          color: colors.ink,
          textAlignVertical: 'top',
        }}
      />
      {error ? (
        <T v="small" style={{ color: colors.red }}>
          {error}
        </T>
      ) : null}
      <Button title="Post" onPress={submit} loading={create.isPending} disabled={body.trim().length === 0} />
    </Card>
  );
}
