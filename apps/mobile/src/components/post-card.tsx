import Ionicons from '@expo/vector-icons/Ionicons';
import type { Post } from '@ipc/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Avatar, Card, Chip, Row, T } from '@/components/ui';
import { api } from '@/lib/api';
import { relativeTime, tierLabel } from '@/lib/format';
import { colors, radius, space } from '@/lib/theme';

export function PostCard({ post, full }: { post: Post; full?: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [like, setLike] = useState({ liked: post.likedByMe, likes: post.likes });
  const toggle = useMutation({
    mutationFn: () => api.likePost(post.id, !like.liked),
    onMutate: () => setLike((l) => ({ liked: !l.liked, likes: l.likes + (l.liked ? -1 : 1) })),
    onSuccess: (s) => {
      setLike(s);
      void qc.invalidateQueries({ queryKey: ['posts'] });
    },
    onError: () => setLike({ liked: post.likedByMe, likes: post.likes }),
  });

  return (
    <Card onPress={full ? undefined : () => router.push({ pathname: '/post/[id]', params: { id: post.id } })}>
      <Row gap={space.md}>
        <Avatar initials={post.author.initials} tone={post.channelSlug === 'wins' ? 'pink' : 'blue'} />
        <View style={{ flex: 1 }}>
          <T v="label">{post.author.name}</T>
          <T v="small">
            {relativeTime(post.createdAt)} · {post.channelSlug.replace(/-/g, ' ')}
          </T>
        </View>
        {post.author.tier !== 'free' ? <Chip label={tierLabel(post.author.tier)} tone="gold" /> : null}
      </Row>
      <T v="body" numberOfLines={full ? undefined : 6}>
        {post.bodyMd}
      </T>
      {post.media.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {post.media.map((m) => (
            <Image
              key={m.id}
              source={{ uri: m.url }}
              recyclingKey={m.id}
              style={{
                width: post.media.length === 1 ? 300 : 220,
                aspectRatio: m.width && m.height ? m.width / m.height : 4 / 3,
                maxHeight: 320,
                borderRadius: radius.ctl,
                backgroundColor: colors.soft,
              }}
              contentFit="cover"
            />
          ))}
        </ScrollView>
      ) : null}
      {post.teamReply ? (
        <View style={{ backgroundColor: colors.pinkTint, padding: space.md, borderRadius: radius.ctl, gap: 2 }}>
          <T v="eyebrow">Team reply</T>
          <T v="small" style={{ color: colors.ink }}>
            {post.teamReply}
          </T>
        </View>
      ) : null}
      <Row gap={space.lg}>
        <Pressable
          onPress={() => toggle.mutate()}
          accessibilityRole="button"
          accessibilityLabel={like.liked ? 'Unlike' : 'Like'}
          hitSlop={8}
        >
          <Row gap={4}>
            <Ionicons name={like.liked ? 'heart' : 'heart-outline'} size={20} color={like.liked ? colors.accent : colors.ink3} />
            <T v="small">{like.likes}</T>
          </Row>
        </Pressable>
        <Row gap={4}>
          <Ionicons name="chatbubble-outline" size={18} color={colors.ink3} />
          <T v="small">{post.comments}</T>
        </Row>
        {post.views > 0 ? (
          <Row gap={4}>
            <Ionicons name="eye-outline" size={18} color={colors.ink3} />
            <T v="small">{post.views}</T>
          </Row>
        ) : null}
      </Row>
    </Card>
  );
}
