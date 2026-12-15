/**
 * Minimal React Native types for compiling the opt-in `/dev-menu` entry without a full RN install.
 * Runtime uses the app's `react-native` peer dependency.
 */
declare module 'react-native' {
  import type { ComponentType, ReactNode } from 'react';

  export type StyleProp = unknown;

  export interface ViewProps {
    style?: StyleProp;
    children?: ReactNode;
    pointerEvents?: 'box-none' | 'none' | 'box-only' | 'auto';
    testID?: string;
  }

  export interface TextProps {
    style?: StyleProp;
    children?: ReactNode;
    numberOfLines?: number;
    testID?: string;
  }

  export interface ScrollViewProps {
    style?: StyleProp;
    contentContainerStyle?: StyleProp;
    children?: ReactNode;
    keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
  }

  export interface PressableProps {
    style?: StyleProp | ((state: { pressed: boolean }) => StyleProp);
    onPress?: () => void;
    onLongPress?: () => void;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
    testID?: string;
  }

  export interface TextInputProps {
    style?: StyleProp;
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
    placeholderTextColor?: string;
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    autoCorrect?: boolean;
    editable?: boolean;
    keyboardType?: string;
  }

  export interface SwitchProps {
    value?: boolean;
    onValueChange?: (value: boolean) => void;
    disabled?: boolean;
    trackColor?: { false?: string; true?: string };
  }

  export interface ModalProps {
    visible?: boolean;
    animationType?: 'none' | 'slide' | 'fade';
    transparent?: boolean;
    onRequestClose?: () => void;
    children?: ReactNode;
  }

  export interface ActivityIndicatorProps {
    color?: string;
    size?: 'small' | 'large' | number;
  }

  export const Linking: {
    openURL(url: string): Promise<void>;
    canOpenURL?(url: string): Promise<boolean>;
  };

  export const DevSettings: {
    addMenuItem(title: string, handler: () => void): void;
  };

  export const Platform: {
    OS: 'ios' | 'android' | 'web' | 'windows' | 'macos';
    select<T>(spec: { ios?: T; android?: T; web?: T; default?: T }): T;
  };

  export const View: ComponentType<ViewProps>;
  export const Text: ComponentType<TextProps>;
  export const ScrollView: ComponentType<ScrollViewProps>;
  export const Pressable: ComponentType<PressableProps>;
  export const TextInput: ComponentType<TextInputProps>;
  export const Switch: ComponentType<SwitchProps>;
  export const Modal: ComponentType<ModalProps>;
  export const ActivityIndicator: ComponentType<ActivityIndicatorProps>;
  export const SafeAreaView: ComponentType<ViewProps>;

  export const StyleSheet: {
    create<T extends Record<string, unknown>>(styles: T): T;
    absoluteFillObject: Record<string, unknown>;
  };
}
