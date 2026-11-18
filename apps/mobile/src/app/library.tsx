import Ionicons from '@expo/vector-icons/Ionicons';
import type { LibraryItem } from '@ipc/contracts';
import { useQuery } from '@tanstack/react-query';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';

import { Card, Chip, Empty, ErrorState, Loading, Pill, Row, Screen, T } from '@/components/ui';
import { api } from '@/lib/api';
import { tierLabel } from '@/lib/format';
import { colors, space } from '@/lib/theme';

export default function LibraryScreen() {
  const [category, setCategory] = useState<string | undefined>();
  const cats = useQuery({ queryKey: ['library', 'categories'], queryFn: api.libraryCategories });
  const items = useQuery({ queryKey: ['library', 'items', category ?? 'all'], queryFn: () => api.libraryItems(category) });

  return (
    <Screen refreshing={items.isRefetching} onRefresh={() => void Promise.all([items.refetch(), cats.refetch()])}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        <Pill label="Everything" active={!category} onPress={() => setCategory(undefined)} />
        {cats.data?.map((c) => (
          <Pill key={c.id} label={`${c.name} · ${c.itemCount}`} active={category === c.slug} onPress={() => setCategory(c.slug)} />
        ))}
      </ScrollView>
      {category ? <T v="small">{cats.data?.find((c) => c.slug === category)?.blurb}</T> : null}
      {items.isPending ? (
        <Loading />
      ) : items.isError ? (
        <ErrorState error={items.error} onRetry={() => items.refetch()} />
      ) : items.data.length === 0 ? (
        <Empty title="Nothing here yet" />
      ) : (
        <Card style={{ gap: 0, paddingVertical: space.xs }}>
          {items.data.map((it, i) => (
            <ItemRow key={it.id} item={it} first={i === 0} />
          ))}
        </Card>
      )}
    </Screen>
  );
}

const extFor = (mime: string | null) => {
  const sub = mime?.split('/')[1] ?? 'bin';
  return { 'vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', jpeg: 'jpg' }[sub] ?? sub.split(/[+.;]/)[0];
};

function ItemRow({ item, first }: { item: LibraryItem; first: boolean }) {
  const [busy, setBusy] = useState(false);

  async function open() {
    if (!item.url) return Alert.alert('Not available', 'This item needs a higher membership tier.');
    void api.openLibraryItem(item.id);
    if (item.kind === 'link') return void WebBrowser.openBrowserAsync(item.url);
    // A stored file: download it into the cache, then hand it to the share
    // sheet so it can be saved to Files / Drive or opened in another app.
    setBusy(true);
    try {
      const dir = new Directory(Paths.cache, 'library');
      if (!dir.exists) dir.create({ intermediates: true });
      const name = `${item.title.replace(/[^\w.-]+/g, '_').slice(0, 60)}.${extFor(item.mime)}`;
      const target = new File(dir, name);
      if (target.exists) target.delete();
      const file = await File.downloadFileAsync(item.url, target);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: item.mime ?? undefined, dialogTitle: item.title });
      } else {
        await WebBrowser.openBrowserAsync(item.url);
      }
    } catch (e) {
      Alert.alert('Download failed', e instanceof Error ? e.message : 'Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.rule,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Ionicons
        name={item.kind === 'link' ? 'link-outline' : item.mime?.startsWith('image/') ? 'image-outline' : 'document-text-outline'}
        size={22}
        color={colors.pinkInk}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label">{item.title}</T>
        <Row>
          <T v="small">{item.kind === 'link' ? 'Link' : (extFor(item.mime) ?? 'file').toUpperCase()}</T>
          {item.minTier !== 'free' ? <Chip label={tierLabel(item.minTier)} tone="gold" /> : null}
        </Row>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.accent} />
      ) : (
        <Ionicons name={item.kind === 'link' ? 'open-outline' : 'download-outline'} size={20} color={colors.ink3} />
      )}
    </Pressable>
  );
}
