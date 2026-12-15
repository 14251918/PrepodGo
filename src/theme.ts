import type { ViewStyle } from 'react-native';

// Темная графитово-фиолетовая палитра: глубокий фон, приподнятые карточки с мягким
// контуром, приглушенные акценты и насыщенный лавандовый для главных действий.
export const colors = {
  bg: '#16161B',
  surface: '#1F1E24',
  ink: '#F3F1FA',
  inkSoft: '#B9B4C9',
  muted: '#8D88A0',
  line: '#2D2B38',
  primary: '#9A7EFF',
  primarySoft: '#332B52',
  danger: '#FF6B70',
  dangerSoft: '#3D1F24',
  white: '#FFFFFF',
  scrim: 'rgba(10, 9, 16, 0.72)',
};

// bg - заливка плашки на темном фоне, fg - цвет текста/иконки на ней,
// solid - насыщенный цвет для рамок и индикаторов.
export const tones = {
  lilac: { bg: '#332B52', fg: '#B9A4FF', solid: '#9A7EFF' },
  mint: { bg: '#12382E', fg: '#5EE6B8', solid: '#2FBF8F' },
  peach: { bg: '#3D261C', fg: '#FFA984', solid: '#FF8A5B' },
  sky: { bg: '#1B3047', fg: '#7CC4FF', solid: '#3B9BEA' },
  pink: { bg: '#4A2237', fg: '#F48FB8', solid: '#E8509B' },
  lemon: { bg: '#3D3418', fg: '#F8D46B', solid: '#F2B705' },
  neutral: { bg: '#27262E', fg: '#B9B4C9', solid: '#8D88A0' },
} as const;

export type Tone = keyof typeof tones;

export const gradients = {
  primary: ['#A78BFA', '#7C5CFA'],
  candy: ['#2D2448', '#3D233D'],
  mint: ['#11362E', '#0E2E2B'],
  sunrise: ['#3E2920', '#3A321B'],
} as const;

export const radius = { sm: 14, md: 20, lg: 28, xl: 36, pill: 999 };

export const fonts = {
  medium: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  heavy: 'Nunito_800ExtraBold',
} as const;

// Мягкие тени под темную тему (на Android оттенок не виден, там elevation).
export const shadow = {
  card: {
    shadowColor: '#000000',
    shadowOpacity: 0.32,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  } as ViewStyle,
  float: {
    shadowColor: '#000000',
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  } as ViewStyle,
};
