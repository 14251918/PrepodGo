import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

const SIZE = 72;

// Кольцо в точке касания: подтверждает, что камера перефокусировалась.
// Появляется при каждом новом key, плавно сжимается и гаснет.
export function FocusRing({ x, y }: { x: number; y: number }) {
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(t, {
      toValue: 1,
      duration: 900,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [t]);

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: x - SIZE / 2,
        top: y - SIZE / 2,
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        borderWidth: 2.5,
        borderColor: '#FFFFFF',
        opacity: t.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 1, 0] }),
        transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1.5, 1] }) }],
      }}
    />
  );
}
