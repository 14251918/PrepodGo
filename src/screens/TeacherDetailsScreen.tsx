import React, { useEffect, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import { useNav } from '../app/navigation/Navigation';
import type { TeacherPhoto } from '../domain/Teacher';
import { photoRepository } from '../storage/PhotoRepository';
import { AppText, Avatar, Button, Card, Chip, IconButton } from '../components/Common';
import { gradients, radius, tones } from '../theme';
import { formatDate } from '../utils/format';

export default function TeacherDetailsScreen({ teacherId }: { teacherId: string }) {
  const insets = useSafeAreaInsets();
  const { teachers, removeTeacher } = useAppData();
  const { pop, push } = useNav();
  const teacher = teachers.find((t) => t.id === teacherId);
  const [photos, setPhotos] = useState<TeacherPhoto[]>([]);

  // После удаления преподавателя экран закрывается сам.
  useEffect(() => {
    if (!teacher) pop();
  }, [teacher, pop]);

  // Фото перечитываются при каждом изменении преподавателя (updatedAt меняется при сохранении).
  const updatedAt = teacher?.updatedAt;
  useEffect(() => {
    let cancelled = false;
    photoRepository
      .listByTeacher(teacherId)
      .then((rows) => {
        if (!cancelled) setPhotos(rows);
      })
      .catch((e) => console.warn('TeacherDetailsScreen: не удалось загрузить фото', e));
    return () => {
      cancelled = true;
    };
  }, [teacherId, updatedAt]);

  if (!teacher) return null;

  const confirmDelete = () => {
    Alert.alert('Удалить преподавателя?', 'Фото и эталоны лица будут удалены с этого телефона.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: () => void removeTeacher(teacher.id) },
    ]);
  };

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
      showsVerticalScrollIndicator={false}
    >
      <LinearGradient colors={gradients.candy} style={[styles.hero, { paddingTop: insets.top + 12 }]}>
        <View style={styles.heroTop}>
          <IconButton icon="chevron-back" onPress={pop} />
          <IconButton
            icon="create-outline"
            onPress={() => push({ name: 'TeacherForm', teacherId: teacher.id })}
          />
        </View>
        <Avatar id={teacher.id} name={teacher.fullName} uri={teacher.avatar} size={120} ring />
        <AppText variant="title" center style={{ marginTop: 16 }}>
          {teacher.fullName}
        </AppText>
        <Chip
          label={teacher.department || 'Кафедра не указана'}
          tone="lilac"
          icon="school-outline"
          style={{ marginTop: 10, alignSelf: 'center' }}
        />
      </LinearGradient>

      <View style={styles.body}>
        <Card>
          <AppText variant="label">О преподавателе</AppText>
          <AppText variant="body" style={{ marginTop: 6 }}>
            {teacher.description || 'Описание не добавлено.'}
          </AppText>
        </Card>

        <Card style={{ gap: 10 }}>
          <AppText variant="label">Фото лица ({photos.length})</AppText>
          {photos.length === 0 ? (
            <AppText variant="body">Фото не добавлены.</AppText>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
              {photos.map((p) => (
                <View key={p.id} style={styles.thumbWrap}>
                  <Image
                    source={{ uri: `data:image/jpeg;base64,${p.image}` }}
                    style={styles.thumb}
                  />
                  {!p.hasEmbedding ? (
                    <View style={styles.thumbBadge}>
                      <Ionicons name="time-outline" size={14} color={tones.peach.fg} />
                    </View>
                  ) : null}
                </View>
              ))}
            </ScrollView>
          )}
          {photos.some((p) => !p.hasEmbedding) ? (
            <AppText variant="caption">
              Значок часов: по этому фото эталон ещё не посчитан и в распознавании не участвует.
            </AppText>
          ) : null}
        </Card>

        <View style={styles.stats}>
          <Card style={styles.stat}>
            <View style={[styles.statIcon, { backgroundColor: tones.mint.bg }]}>
              <Ionicons name="scan" size={20} color={tones.mint.fg} />
            </View>
            <AppText variant="h2">{teacher.photosCount}</AppText>
            <AppText variant="caption">фото лица</AppText>
          </Card>
          <Card style={styles.stat}>
            <View style={[styles.statIcon, { backgroundColor: tones.sky.bg }]}>
              <Ionicons name="calendar-outline" size={20} color={tones.sky.fg} />
            </View>
            <AppText variant="h3" numberOfLines={2}>
              {formatDate(teacher.createdAt)}
            </AppText>
            <AppText variant="caption">добавлен</AppText>
          </Card>
        </View>

        <Button
          title="Удалить преподавателя"
          variant="danger"
          icon="trash-outline"
          onPress={confirmDelete}
          style={{ marginTop: 8 }}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 32,
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
  },
  heroTop: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  body: { padding: 16, gap: 14 },
  thumbs: { gap: 10 },
  thumbWrap: { width: 88, height: 88 },
  thumb: { width: 88, height: 88, borderRadius: radius.md, backgroundColor: tones.lilac.bg },
  thumbBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: tones.peach.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stats: { flexDirection: 'row', gap: 14 },
  stat: { flex: 1, gap: 4, borderRadius: radius.lg },
  statIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
});
