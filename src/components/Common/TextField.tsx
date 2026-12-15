import React, { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { AppText } from './AppText';
import { colors, fonts, radius } from '../../theme';

type Props = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  editable?: boolean;
};

export function TextField({ label, value, onChangeText, placeholder, multiline, editable = true }: Props) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={{ gap: 6 }}>
      <AppText variant="label">{label}</AppText>
      <View style={[styles.box, focused && styles.focused, multiline && styles.multiline]}>
        <TextInput
          value={value}
          editable={editable}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline={multiline}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, multiline && { textAlignVertical: 'top', minHeight: 72 }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.line,
    paddingHorizontal: 16,
  },
  focused: { borderColor: colors.primary },
  multiline: { paddingVertical: 8 },
  input: {
    fontFamily: fonts.medium,
    fontSize: 16,
    color: colors.ink,
    minHeight: 50,
    paddingVertical: 0,
  },
});
