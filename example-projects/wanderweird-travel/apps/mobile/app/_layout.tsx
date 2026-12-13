import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LogBox } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {
  useFonts,
  Syne_700Bold,
  Syne_800ExtraBold,
} from '@expo-google-fonts/syne';
import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_700Bold,
} from '@expo-google-fonts/dm-sans';
import {
  MockifyerDevMenu,
  registerMockifyerDevMenuItem,
  type MockifyerDevMenuHandle,
} from '@sgedda/mockifyer-fetch/dev-menu';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { CmsProvider } from '../src/context/CmsContext';
import {
  MockifyerAppProvider,
  useMockifyerApp,
  type MockifyerAppContextValue,
} from '../src/context/MockifyerContext';
import { initializeMockifyer } from '../src/mockifyer-setup';
import { registerMockifyerDevMenuShortcut } from '../src/dev/register-dev-menu';
import { LoadingBlock, Screen } from '../src/components/ui';
import { colors } from '../src/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Safety net only, and only when Metro is started with EXPO_PUBLIC_E2E=1.
// Must be a static `process.env.EXPO_PUBLIC_E2E` read (Expo inlines that via
// expo/virtual/env). Do not use this to paper over app or Mockifyer warnings.
if (process.env.EXPO_PUBLIC_E2E === '1') {
  LogBox.ignoreAllLogs();
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) {
      return;
    }
    const root = segments[0];
    const inAuth = root === '(auth)';
    const inDevMenu = root === 'dev-menu';
    if (!user && !inAuth && !inDevMenu) {
      router.replace('/(auth)/login');
    } else if (user && inAuth) {
      router.replace('/(tabs)/trips');
    }
  }, [user, loading, segments, router]);

  if (loading) {
    return (
      <Screen>
        <LoadingBlock label="Checking your passport…" />
      </Screen>
    );
  }

  return <>{children}</>;
}

function DevMenuShortcut() {
  const router = useRouter();

  useEffect(() => {
    return registerMockifyerDevMenuShortcut(router);
  }, [router]);

  return null;
}

/**
 * Hosted-dashboard floating lane menu (scenario / date). Shown whenever Mockifyer
 * is active — complements the fuller `/dev-menu` screen (record toggles, etc.).
 */
function HostedLaneDevMenu() {
  const router = useRouter();
  const { instance, dashboardBaseUrl, clientId, status } = useMockifyerApp();
  const menuRef = useRef<MockifyerDevMenuHandle>(null);

  useEffect(() => {
    if (!__DEV__ || status !== 'active') {
      return;
    }
    return registerMockifyerDevMenuItem(() => menuRef.current?.open());
  }, [status]);

  if (!__DEV__ || status !== 'active') {
    return null;
  }

  return (
    <MockifyerDevMenu
      ref={menuRef}
      dashboardBaseUrl={dashboardBaseUrl}
      clientId={clientId}
      getClientId={() => instance?.getClientId()}
      setClientId={(lane) => instance?.setClientId(lane)}
      badgeGesture="longPress"
      badgeLabel="M"
      extraItems={[
        {
          id: 'full-dev-menu',
          label: 'Open full WanderWeird Dev Menu',
          hint: 'Record mode, create scenario, and more',
          onPress: () => {
            router.push('/dev-menu');
          },
        },
      ]}
    />
  );
}

export default function RootLayout() {
  const [mockReady, setMockReady] = useState(false);
  const [mockifyerValue, setMockifyerValue] = useState<MockifyerAppContextValue>({
    ready: false,
    status: 'pending',
    instance: null,
    backend: 'hybrid',
    dashboardBaseUrl: 'http://localhost:3002',
    clientId: 'wanderweird-demo',
  });
  const [fontsLoaded] = useFonts({
    Syne_700Bold,
    Syne_800ExtraBold,
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_700Bold,
  });

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const bootResult = await initializeMockifyer();
        if (cancelled) {
          return;
        }
        setMockifyerValue({
          ready: true,
          status: bootResult.result.status,
          instance: bootResult.result.instance,
          backend: bootResult.backend,
          dashboardBaseUrl: bootResult.dashboardBaseUrl,
          clientId: bootResult.clientId,
        });
      } catch (error) {
        console.warn('[Wanderweird] Mockifyer init failed', error);
        if (!cancelled) {
          setMockifyerValue((prev) => ({
            ...prev,
            ready: true,
            status: 'not_activated',
            instance: null,
          }));
        }
      } finally {
        if (!cancelled) {
          setMockReady(true);
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (fontsLoaded && mockReady) {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [fontsLoaded, mockReady]);

  const providerValue = useMemo(() => mockifyerValue, [mockifyerValue]);

  if (!fontsLoaded || !mockReady) {
    return (
      <Screen>
        <LoadingBlock label="Warming up the mockiverse…" />
      </Screen>
    );
  }

  return (
    <MockifyerAppProvider value={providerValue}>
      <AuthProvider>
        <CmsProvider>
          <StatusBar style="light" />
          <DevMenuShortcut />
          <AuthGate>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.ink },
                animation: 'fade',
              }}
            >
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen
                name="dev-menu"
                options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
              />
            </Stack>
          </AuthGate>
          <HostedLaneDevMenu />
        </CmsProvider>
      </AuthProvider>
    </MockifyerAppProvider>
  );
}
