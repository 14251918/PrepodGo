import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppData } from '../app/providers/AppDataProvider';
import type { SiteProgress } from '../app/providers/AppDataProvider';
import { useNav, useTabBarInset } from '../app/navigation/Navigation';
import { ENGINE_LABEL, faceEmbedder } from '../vision';
import { recognitionJournal, useJournal } from '../vision/journalStore';
import { seed } from '../data/seed';
import { pickAndParseBackupFile } from '../data/fileBackup';
import { parseSource } from '../data/siteImport';
import { AppText, Button, Card, IconButton, StatusBarScrim } from '../components/Common';
import { JournalSheet } from '../components/JournalSheet/JournalSheet';
import type { Teacher } from '../domain/Teacher';
import { colors, gradients, radius, tones } from '../theme';

const MIN = 0.3;
const MAX = 0.9;
const STEP = 0.05;

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarInset();
  const { push } = useNav();
  const { settings, updateSettings, importSeed, importFromBackup, refreshFromSite, teachers } =
    useAppData();
  const journal = useJournal();
  const [journalOpen, setJournalOpen] = useState(false);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [fileImporting, setFileImporting] = useState<{ done: number; total: number } | null>(null);
  const [siteProgress, setSiteProgress] = useState<SiteProgress | null>(null);

  const teachersById = useMemo(
    () => new Map<string, Teacher>(teachers.map((t) => [t.id, t])),
    [teachers]
  );

  const seedCount = seed.teachers?.length ?? 0;
  const source = parseSource(seed.source ?? '', seed.allDepartments);
  const sourceHost = source ? source.url.replace(/^https?:\/\//i, '').split('/')[0] : '';
  const appVersion = Constants.expoConfig?.version ?? '—';
  const busyAny = importing !== null || fileImporting !== null || siteProgress !== null;

  const setThreshold = (value: number) => {
    const clamped = Math.min(MAX, Math.max(MIN, value));
    void updateSettings({ threshold: Math.round(clamped * 100) / 100 });
  };

  const runImport = async () => {
    setImporting({ done: 0, total: seedCount });
    try {
      const result = await importSeed((done, total) => setImporting({ done, total }));
      Alert.alert(
        'Встроенная база загружена',
        `Добавлено: ${result.added}\nУже были в списке: ${result.skipped}\nБез подходящего фото: ${result.withoutPhoto}`
      );
    } catch (error) {
      Alert.alert('Загрузка не удалась', error instanceof Error ? error.message : 'Неизвестная ошибка');
    } finally {
      setImporting(null);
    }
  };

  const runFileImport = async () => {
    try {
      const parsed = await pickAndParseBackupFile();
      if (!parsed) return;
      setFileImporting({ done: 0, total: parsed.length });
      const result = await importFromBackup(parsed, (done, total) =>
        setFileImporting({ done, total })
      );
      Alert.alert(
        'Импорт завершён',
        `Добавлено: ${result.added}\nУже были в списке: ${result.skipped}\nБез подходящего фото: ${result.withoutPhoto}`
      );
    } catch (error) {
      Alert.alert(
        'Импорт не удался',
        error instanceof Error ? error.message : 'Неизвестная ошибка'
      );
    } finally {
      setFileImporting(null);
    }
  };

  const runSiteUpdate = async () => {
    setSiteProgress({ stage: 'list', done: 0, total: 0 });
    try {
      const r = await refreshFromSite(setSiteProgress);
      const failed = r.failedPages > 0 ? `\nСтраниц не загрузилось: ${r.failedPages}` : '';
      Alert.alert(
        'База обновлена',
        `Найдено на сайте: ${r.found}\nДобавлено новых: ${r.added}\nДополнено: ${r.updated}\nБез изменений: ${r.unchanged}\nФото не загрузилось: ${r.photoFailed}${failed}`
      );
    } catch (error) {
      Alert.alert('Не удалось обновить', error instanceof Error ? error.message : 'Неизвестная ошибка');
    } finally {
      setSiteProgress(null);
    }
  };

  const progressText = siteProgress
    ? siteProgress.stage === 'save'
      ? `Загружаю фото и сохраняю: ${siteProgress.done} из ${siteProgress.total}…`
      : siteProgress.pages
        ? `Читаю сайт: кафедра ${siteProgress.page} из ${siteProgress.pages}, найдено ${siteProgress.done}`
        : 'Читаю страницу сайта…'
    : null;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 8, paddingBottom: bottomInset + 16 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <AppText variant="title" style={{ paddingHorizontal: 4 }}>
          Настройки
        </AppText>

        <LinearGradient colors={gradients.mint} style={styles.hero}>
          <View style={[styles.heroIcon, { backgroundColor: 'rgba(94, 230, 184, 0.16)' }]}>
            <Ionicons name="lock-closed" size={22} color={tones.mint.fg} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="h3">Всё остаётся на телефоне</AppText>
            <AppText variant="body" style={{ marginTop: 2 }}>
              Распознавание работает без интернета. Фото и данные лиц никуда не отправляются.
            </AppText>
          </View>
        </LinearGradient>

        <Card style={{ gap: 14 }}>
          <View>
            <AppText variant="h3">Порог совпадения</AppText>
            <AppText variant="caption">
              Косинусное сходство модели ×100, это не вероятность. Выше порог: реже ошибается, но
              чаще говорит «Неизвестно».
            </AppText>
          </View>
          <View style={styles.stepper}>
            <IconButton
              icon="remove"
              onPress={() => setThreshold(settings.threshold - STEP)}
              style={styles.stepBtn}
              color={colors.primary}
            />
            <AppText variant="display" color={colors.primary}>
              {Math.round(settings.threshold * 100)}%
            </AppText>
            <IconButton
              icon="add"
              onPress={() => setThreshold(settings.threshold + STEP)}
              style={styles.stepBtn}
              color={colors.primary}
            />
          </View>
          <View style={styles.scale}>
            <View
              style={[
                styles.scaleFill,
                { width: `${((settings.threshold - MIN) / (MAX - MIN)) * 100}%` },
              ]}
            />
          </View>
        </Card>

        <Card style={{ gap: 14 }}>
          <View>
            <AppText variant="h3">Порог добавления фото из сканера</AppText>
            <AppText variant="caption">Кнопка над рамкой появляется при уверенном совпадении. По умолчанию 60%. Фактический порог не ниже обычного порога распознавания.</AppText>
          </View>
          <View style={styles.stepper}>
            <IconButton icon="remove" style={styles.stepBtn} color={colors.primary}
              onPress={() => void updateSettings({ enrollmentThreshold: Math.round(Math.max(MIN, settings.enrollmentThreshold - STEP) * 100) / 100 })} />
            <AppText variant="display" color={colors.primary}>{Math.round(settings.enrollmentThreshold * 100)}%</AppText>
            <IconButton icon="add" style={styles.stepBtn} color={colors.primary}
              onPress={() => void updateSettings({ enrollmentThreshold: Math.round(Math.min(MAX, settings.enrollmentThreshold + STEP) * 100) / 100 })} />
          </View>
          <View style={styles.scale}><View style={[styles.scaleFill, { width: `${((settings.enrollmentThreshold - MIN) / (MAX - MIN)) * 100}%` }]} /></View>
          <AppText variant="caption">Текущий порог сохранения: {Math.round(Math.max(settings.threshold, settings.enrollmentThreshold) * 100)}%. Сходство не является вероятностью.</AppText>
        </Card>

        <Card style={{ gap: 14 }}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <AppText variant="h3">Показывать сходство</AppText>
              <AppText variant="caption">Число на рамке и в карточке результата</AppText>
            </View>
            <Switch
              value={settings.showSimilarity}
              onValueChange={(v) => void updateSettings({ showSimilarity: v })}
              trackColor={{ false: colors.line, true: colors.primary }}
              thumbColor={colors.white}
            />
          </View>
        </Card>

        <Card style={{ gap: 12 }}>
          <View>
            <AppText variant="h3">Журнал распознавания</AppText>
            <AppText variant="caption">
              Кого камера опознала последними, со сходством и возможными кандидатами из базы. Хранится
              только до закрытия приложения.
            </AppText>
          </View>
          <Button
            title={journal.length > 0 ? `Открыть журнал (${journal.length})` : 'Открыть журнал'}
            variant="soft"
            icon="time-outline"
            onPress={() => setJournalOpen(true)}
          />
        </Card>

        <Card style={{ gap: 12 }}>
          <View>
            <AppText variant="h3">Обновить с сайта</AppText>
            <AppText variant="caption">
              {source
                ? `Сайт: ${sourceHost}${source.allDepartments ? ' (все кафедры)' : ''}. Нужен интернет; без него приложение работает с локальной базой. Новые преподаватели добавятся, существующие не удаляются и не перезаписываются.`
                : 'Ссылка не указана: добавьте адрес в поле "source" в src/data/teachers_seed.json.'}
            </AppText>
          </View>
          <Button
            title="Обновить базу"
            icon="refresh"
            onPress={() => void runSiteUpdate()}
            disabled={!source || busyAny}
            loading={siteProgress !== null}
          />
          {progressText ? (
            <AppText variant="caption" center>
              {progressText}
            </AppText>
          ) : null}
        </Card>

        <Card style={{ gap: 12 }}>
          <View>
            <AppText variant="h3">Резервная копия и база</AppText>
            <AppText variant="caption">
              Можно импортировать преподавателей из своего JSON-файла (выгруженного через долгое
              нажатие на вкладке «Преподаватели») или загрузить встроенный список из {seedCount}{' '}
              преподавателей. Существующие по ФИО пропускаются.
            </AppText>
          </View>
          <Button
            title="Импортировать из своего файла"
            variant="soft"
            icon="document-text-outline"
            onPress={() => void runFileImport()}
            disabled={busyAny}
            loading={fileImporting !== null}
          />
          {fileImporting ? (
            <AppText variant="caption" center>
              Импорт из файла: {fileImporting.done} из {fileImporting.total}…
            </AppText>
          ) : null}
          <Button
            title="Загрузить встроенную базу"
            variant="soft"
            icon="cloud-download-outline"
            onPress={() => void runImport()}
            disabled={seedCount === 0 || busyAny}
            loading={importing !== null}
          />
          {importing ? (
            <AppText variant="caption" center>
              Обработано {importing.done} из {importing.total}…
            </AppText>
          ) : null}
        </Card>

        <Card style={{ gap: 10 }}>
          <AppText variant="h3">О приложении</AppText>
          <InfoRow label="Версия" value={appVersion} />
          <InfoRow label="Распознавание" value={ENGINE_LABEL} />
          <InfoRow label="Модель эмбеддингов" value={faceEmbedder.modelVersion} />
        </Card>
      </ScrollView>
      <StatusBarScrim />

      <JournalSheet
        visible={journalOpen}
        entries={journal}
        teachersById={teachersById}
        onClose={() => setJournalOpen(false)}
        onClear={() => recognitionJournal.clear()}
        onOpenTeacher={(teacherId) => {
          setJournalOpen(false);
          setTimeout(() => push({ name: 'TeacherDetails', teacherId }), 220);
        }}
      />
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <AppText variant="caption">{label}</AppText>
      <AppText variant="label" style={{ flexShrink: 1, textAlign: 'right' }}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 14 },
  hero: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    padding: 18,
    borderRadius: radius.lg,
  },
  heroIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBtn: { backgroundColor: tones.lilac.bg },
  scale: { height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' },
  scaleFill: { height: '100%', borderRadius: 4, backgroundColor: colors.primary },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
});
