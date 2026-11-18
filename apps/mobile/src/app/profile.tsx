import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Avatar, Button, Card, Chip, ErrorState, Field, ListRow, Loading, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { longDate, tierLabel } from '@/lib/format';
import { space } from '@/lib/theme';

export default function ProfileScreen() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [fullName, setFullName] = useState('');
  const [city, setCity] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (me.data) {
      setFullName(me.data.fullName);
      setCity(me.data.city);
    }
  }, [me.data]);

  const save = useMutation({
    mutationFn: () => api.updateProfile({ fullName: fullName.trim(), city: city.trim() || null }),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
  });

  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  const m = me.data;

  return (
    <Screen>
      <Card style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
        {m.avatarUrl && !m.initialsOnly ? (
          <Image source={{ uri: m.avatarUrl }} style={{ width: 88, height: 88, borderRadius: 44 }} />
        ) : (
          <Avatar initials={m.initials} size={88} />
        )}
        <T v="title">{m.fullName}</T>
        <Row>
          <Chip label={tierLabel(m.tier)} tone={m.tier === 'free' ? 'grey' : 'gold'} />
          <Chip label={m.memberCode} tone="blue" />
        </Row>
        <T v="small">Member since {longDate(m.joinedAt)}</T>
      </Card>

      <Card style={{ gap: space.md }}>
        <T v="heading">Your details</T>
        <Field label="Full name" value={fullName} onChangeText={(v) => { setFullName(v); setSaved(false); }} autoComplete="name" />
        <Field label="City" value={city} onChangeText={(v) => { setCity(v); setSaved(false); }} />
        {save.isError ? <T v="small" style={{ color: 'red' }}>{save.error.message}</T> : null}
        <Button
          title={saved ? 'Saved' : 'Save'}
          onPress={() => save.mutate()}
          loading={save.isPending}
          disabled={fullName.trim().length < 2}
        />
      </Card>

      <Card style={{ gap: 0 }}>
        <ListRow title="Email" subtitle={m.email} />
        {m.phone ? <ListRow title="Phone" subtitle={m.phone} /> : null}
        {m.socials.map((s) => (
          <ListRow key={s.network} title={s.network} subtitle={s.handle} />
        ))}
      </Card>
      <View>
        <T v="small">Photo, bio and directory listing can be changed on the website for now.</T>
      </View>
    </Screen>
  );
}
