import React from 'react';
import { LogBox, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  useFonts,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
} from '@expo-google-fonts/nunito';
import { AppDataProvider } from './src/app/providers/AppDataProvider';
import { NavProvider } from './src/app/navigation/Navigation';
import { RootNavigator } from './src/app/navigation/RootNavigator';
import { colors } from './src/theme';

// На Android/MIUI при сворачивании приложения ОС временно отключает камеру
// и CameraX присылает транзитную ошибку, которая не влияет на работу после возврата.
LogBox.ignoreLogs([
  'Camera is disabled, probably due to a device policy',
  'Cancelled due to another zoom value being set',
]);

export default function App() {
  const [fontsLoaded] = useFonts({ Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold });

  if (!fontsLoaded) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <AppDataProvider>
        <NavProvider>
          <RootNavigator />
        </NavProvider>
      </AppDataProvider>
    </SafeAreaProvider>
  );
}
