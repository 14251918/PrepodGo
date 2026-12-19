import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText } from '../../components/Common';
import { colors, gradients } from '../../theme';
import { useAppData } from '../providers/AppDataProvider';
import { useNav } from './Navigation';
import type { StackRoute } from './Navigation';
import { FloatingTabBar } from './FloatingTabBar';
import ScannerScreen from '../../screens/ScannerScreen';
import TeachersScreen from '../../screens/TeachersScreen';
import SettingsScreen from '../../screens/SettingsScreen';
import TeacherDetailsScreen from '../../screens/TeacherDetailsScreen';
import TeacherFormScreen from '../../screens/TeacherFormScreen';
import SmartImportScreen from '../../screens/SmartImportScreen';

function StackLayer({ children }: { children: React.ReactNode }) {
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(t, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [t]);

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: colors.bg,
          opacity: t,
          transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

function renderRoute(route: StackRoute) {
  switch (route.name) {
    case 'TeacherDetails':
      return <TeacherDetailsScreen teacherId={route.teacherId} />;
    case 'TeacherForm':
      return <TeacherFormScreen teacherId={route.teacherId} />;
    case 'SmartImport':
      return <SmartImportScreen assets={route.assets} targetTeacherId={route.targetTeacherId} />;
  }
}

function Boot({ error }: { error: string | null }) {
  return (
    <LinearGradient colors={gradients.candy} style={styles.boot}>
      <AppText variant="display">ПреподGo</AppText>
      {error ? (
        <AppText variant="body" center style={{ marginTop: 12, paddingHorizontal: 32 }}>
          Не удалось открыть базу данных: {error}
        </AppText>
      ) : (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 16 }} />
      )}
    </LinearGradient>
  );
}

export function RootNavigator() {
  const { ready, error } = useAppData();
  const { tab, stack } = useNav();

  if (!ready) return <Boot error={error} />;

  const top = stack[stack.length - 1];

  return (
    <View style={styles.root}>
      {tab === 'Scanner' && <ScannerScreen />}
      {tab === 'Teachers' && <TeachersScreen />}
      {tab === 'Settings' && <SettingsScreen />}
      {top ? (
        <StackLayer key={`${stack.length}-${top.name}`}>{renderRoute(top)}</StackLayer>
      ) : (
        <FloatingTabBar />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
