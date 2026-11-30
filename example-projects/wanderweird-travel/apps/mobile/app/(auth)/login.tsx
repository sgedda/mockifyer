import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradientish } from '../../src/components/Atmosphere';
import { BrandMark, Button, Subtitle, Title } from '../../src/components/ui';
import { useAuth } from '../../src/context/AuthContext';
import { readEnv } from '../../src/dev/mockifyer-env';
import { colors, radii, spacing } from '../../src/theme/tokens';

function readLaunchScenario(): string | undefined {
  // Read the native module directly. @sgedda/mockifyer-core auto-applies
  // LaunchArguments.value().scenario, but Metro package exports can resolve
  // the browser entry of core/fetch on a native bundle, so getCurrentScenario()
  // may not see the override even when the launch argument is present.
  try {
    const { LaunchArguments } = require('react-native-launch-arguments') as typeof import('react-native-launch-arguments');
    const value = LaunchArguments.value<{ scenario?: unknown }>().scenario;
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  } catch {
    // Not linked (Expo Go) or unavailable on web.
  }
  return undefined;
}

function readCoreScenario(): string | undefined {
  // The Metro browser entry of @sgedda/mockifyer-core does not export
  // getCurrentScenario. Calling a named import crashes the login screen.
  try {
    const core = require('@sgedda/mockifyer-core') as { getCurrentScenario?: unknown };
    const fn = core.getCurrentScenario;
    if (typeof fn !== 'function') {
      return undefined;
    }
    const value = (fn as () => unknown)();
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim();
    }
  } catch {
    // Browser stub or a core entry without this helper.
  }
  return undefined;
}

function MockifyerScenarioLabel() {
  // Native Maestro only. Hidden on web so a missing core export cannot
  // take down the login screen during Playwright E2E. Also hidden in a
  // store/production build so the label is not a product UI element.
  try {
    const visible =
      Platform.OS !== 'web' && (__DEV__ || readEnv('EXPO_PUBLIC_E2E') === '1');
    if (!visible) {
      return null;
    }
    const scenario = readLaunchScenario() ?? readCoreScenario() ?? 'default';
    return (
      <Text testID="mockifyer-scenario-label" style={styles.scenarioLabel}>
        {`Mockifyer scenario: ${scenario}`}
      </Text>
    );
  } catch {
    return null;
  }
}

export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState('wanderer');
  const [password, setPassword] = useState('wanderer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit() {
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <LinearGradientish>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.wrap}
      >
        <View>
          <BrandMark />
          <Title>Plan your{'\n'}next trip</Title>
          <Subtitle>
            Browse destinations, save itineraries, and keep your travel notes in one place.
          </Subtitle>

          <View style={styles.form}>
            <Text style={styles.label}>Username</Text>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              value={username}
              onChangeText={setUsername}
              style={styles.input}
              placeholderTextColor={colors.slate}
              placeholder="username"
            />
            <Text style={styles.label}>Password</Text>
            <TextInput
              secureTextEntry
              value={password}
              onChangeText={setPassword}
              style={styles.input}
              placeholderTextColor={colors.slate}
              placeholder="password"
            />
            <Button testID="login-sign-in" label={busy ? 'Signing in…' : 'Sign in'} onPress={onSubmit} disabled={busy} />
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>
        </View>

        <View style={styles.hintBox}>
          <MockifyerScenarioLabel />
          <Text style={styles.hintTitle}>Demo accounts</Text>
          <Text style={styles.hint}>wanderer / wanderer</Text>
          <Text style={styles.hint}>jetlag / jetlag</Text>
        </View>
      </KeyboardAvoidingView>
    </LinearGradientish>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: 72,
    paddingBottom: spacing.xl,
    justifyContent: 'space-between',
  },
  form: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  label: {
    fontFamily: 'DMSans_500Medium',
    color: colors.slate,
    marginTop: spacing.sm,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderColor: 'rgba(232,244,242,0.14)',
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
    color: colors.foam,
    fontFamily: 'DMSans_400Regular',
    fontSize: 16,
  },
  error: {
    color: colors.danger,
    fontFamily: 'DMSans_500Medium',
    marginTop: spacing.sm,
  },
  hintBox: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(232,244,242,0.1)',
    paddingTop: spacing.md,
    gap: 4,
  },
  scenarioLabel: {
    fontFamily: 'DMSans_400Regular',
    color: colors.slate,
    marginBottom: spacing.sm,
  },
  hintTitle: {
    fontFamily: 'DMSans_700Bold',
    color: colors.foam,
    marginBottom: 4,
  },
  hint: {
    fontFamily: 'DMSans_400Regular',
    color: colors.slate,
  },
});
