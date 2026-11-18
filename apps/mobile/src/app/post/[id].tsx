import { CreateComment, type Comment } from '@ipc/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';

import { PostCard } from '@/components/post-card';
import { Avatar, Button, Card, ErrorState, Field, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { colors, space } from '@/lib/theme';

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  // The feed has no single-post endpoint; the post comes from the cached feed.
  const post = qc
    .getQueriesData<Awaited<ReturnType<typeof api.posts>>>({ queryKey: ['posts'] })
    .flatMap(([, d]) => d ?? [])
    .find((p) => p.id === id);
  const comments = useQuery({ queryKey: ['comments', id], queryFn: () => api.comments(id) });
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (input: CreateComment) => api.addComment(id, input),
    onSuccess: () => {
      setBody('');
      setReplyTo(null);
      void qc.invalidateQueries({ queryKey: ['comments', id] });
      void qc.invalidateQueries({ queryKey: ['posts'] });
    },
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    setError(null);
    const parsed = CreateComment.safeParse({ bodyMd: body, parentId: replyTo?.id ?? null });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check your comment');
    add.mutate(parsed.data);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Screen>
        {post ? <PostCard post={post} full /> : null}
        <T v="heading">Comments</T>
        {comments.isPending ? (
          <Loading />
        ) : comments.isError ? (
          <ErrorState error={comments.error} onRetry={() => comments.refetch()} />
        ) : comments.data.length === 0 ? (
          <T v="small">No comments yet.</T>
        ) : (
          comments.data.map((c) => (
            <View key={c.id} style={{ gap: space.sm }}>
              <CommentView comment={c} onReply={() => setReplyTo(c)} />
              {c.replies.map((r) => (
                <View key={r.id} style={{ marginLeft: space.xl }}>
                  <CommentView comment={r} />
                </View>
              ))}
            </View>
          ))
        )}
        <Card style={{ gap: space.md }}>
          {replyTo ? (
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="small">Replying to {replyTo.author.name}</T>
              <Button tone="ghost" title="Cancel" onPress={() => setReplyTo(null)} />
            </Row>
          ) : null}
          <Field label="Add a comment" value={body} onChangeText={setBody} multiline maxLength={2000} error={error} />
          <Button title="Comment" onPress={submit} loading={add.isPending} disabled={!body.trim()} />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function CommentView({ comment: c, onReply }: { comment: Comment; onReply?: () => void }) {
  return (
    <Card style={{ padding: space.md }}>
      <Row>
        <Avatar initials={c.author.initials} size={28} tone="blue" />
        <T v="label" style={{ flex: 1 }}>
          {c.author.name}
        </T>
        <T v="small">{relativeTime(c.createdAt)}</T>
      </Row>
      <T v="body" style={c.deleted ? { color: colors.ink3, fontStyle: 'italic' } : undefined}>
        {c.bodyMd}
      </T>
      {onReply && !c.deleted ? (
        <View style={{ alignItems: 'flex-start' }}>
          <Button tone="ghost" title="Reply" onPress={onReply} style={{ minHeight: 30, paddingHorizontal: 0 }} />
        </View>
      ) : null}
    </Card>
  );
}
