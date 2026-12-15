import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  DEMO_MODE_FORBIDDEN_HINT,
  DevMenuApiError,
  ensureWebRuntimeConfigLoaded,
  loadLaneDevMenuSnapshot,
  resolveDevMenuClientId,
  resolveDevMenuDashboardBaseUrl,
  saveWebDashboardUrlToLocalStorage,
  setLaneFixedDate,
  setLaneScenario,
  type LaneDevMenuSnapshot,
} from './api';
import { shouldShowDashboardUrlUi } from './dashboard-url-visibility';
import {
  formatScenarioBadgeLabel,
  resolveScenarioBadgeColors,
  resolveSimulatedBadgeDateIso,
} from './scenario-badge-label';
import { shiftCalendarDays } from './to-iso-fixed-date';
import type {
  MockifyerDevMenuExtraItem,
  MockifyerDevMenuHandle,
  MockifyerDevMenuProps,
} from './types';
import { clientLaneSettingsUrl } from './urls';

/** Poll interval while the opt-in scenario badge is mounted (ms). */
const SCENARIO_BADGE_POLL_MS = 2500;

const COLORS = {
  ink: '#0f1419',
  panel: '#1a222c',
  border: 'rgba(232,244,242,0.16)',
  foam: '#e8f4f2',
  muted: '#8b9aa8',
  accent: '#3ddc97',
  warn: '#f0b429',
  danger: '#f07178',
  badge: 'rgba(61,220,151,0.92)',
  badgeText: '#0a1210',
} as const;

function badgePositionStyle(
  position: NonNullable<MockifyerDevMenuProps['badgePosition']>
): Record<string, number> {
  switch (position) {
    case 'bottom-left':
      return { bottom: 28, left: 16 };
    case 'top-right':
      return { top: 56, right: 16 };
    case 'top-left':
      return { top: 56, left: 16 };
    case 'bottom-right':
    default:
      return { bottom: 28, right: 16 };
  }
}

function ExtraRow({
  item,
  busy,
}: {
  item: MockifyerDevMenuExtraItem;
  busy: boolean;
}): React.ReactElement {
  const isToggle = typeof item.onValueChange === 'function';
  return (
    <View style={styles.extraRow}>
      <View style={styles.extraCopy}>
        <Text style={styles.rowLabel}>{item.label}</Text>
        {item.hint ? <Text style={styles.hint}>{item.hint}</Text> : null}
      </View>
      {isToggle ? (
        <Switch
          value={item.value === true}
          onValueChange={(next) => {
            void item.onValueChange?.(next);
          }}
          disabled={item.disabled || busy}
          trackColor={{ true: COLORS.accent, false: COLORS.border }}
        />
      ) : (
        <Pressable
          disabled={item.disabled || busy || !item.onPress}
          onPress={() => {
            void item.onPress?.();
          }}
          style={[styles.smallButton, (item.disabled || busy) && styles.disabled]}
        >
          <Text style={styles.smallButtonLabel}>Open</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Floating in-app Mockifyer control plane for hosted dashboard **client lanes**.
 * Opt-in import: `@sgedda/mockifyer-fetch/dev-menu`.
 */
export const MockifyerDevMenu = forwardRef<MockifyerDevMenuHandle, MockifyerDevMenuProps>(
  function MockifyerDevMenu(props, ref) {
    const {
      dashboardBaseUrl: dashboardBaseUrlProp,
      proxyBaseUrl,
      clientId: clientIdProp,
      getClientId,
      setClientId,
      badgeVisible = true,
      badgeGesture = 'longPress',
      badgeLabel = 'M',
      badgePosition = 'bottom-right',
      initiallyOpen = false,
      extraItems,
      hideDashboardUrl = false,
      showScenarioBadge = false,
      scenarioBadgePosition = 'top-left',
      scenarioBadgeActiveColors,
      scenarioBadgeRealDataColors,
      onOpenChange,
      testID = 'mockifyer-dev-menu',
    } = props;

    const showDashboardUrlUi = shouldShowDashboardUrlUi(hideDashboardUrl);

    const [dashboardBaseUrl, setDashboardBaseUrl] = useState(
      () => resolveDevMenuDashboardBaseUrl(dashboardBaseUrlProp ?? proxyBaseUrl)
    );

    const [open, setOpen] = useState(initiallyOpen);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [snapshot, setSnapshot] = useState<LaneDevMenuSnapshot | null>(null);
    const [laneClientId, setLaneClientId] = useState(
      () =>
        resolveDevMenuClientId({ clientId: clientIdProp, getClientId }) ?? ''
    );
    const [dateInput, setDateInput] = useState('');

    const onRealData = !snapshot?.activeScenario;
    const simulatedBadgeDateIso = resolveSimulatedBadgeDateIso({
      isRealData: onRealData,
      laneFixedDate: snapshot?.laneFixedDate,
      dateManipulation: snapshot?.dateManipulation,
      currentDate: snapshot?.currentDate,
    });
    const scenarioBadgeLabel = formatScenarioBadgeLabel(
      snapshot?.activeScenario,
      simulatedBadgeDateIso
    );
    const scenarioBadgeColors = resolveScenarioBadgeColors({
      isRealData: onRealData,
      activeColors: scenarioBadgeActiveColors,
      realDataColors: scenarioBadgeRealDataColors,
    });

    useEffect(() => {
      let cancelled = false;
      void (async () => {
        await ensureWebRuntimeConfigLoaded();
        if (cancelled) {
          return;
        }
        const resolved = resolveDevMenuDashboardBaseUrl(
          dashboardBaseUrlProp ?? proxyBaseUrl
        );
        setDashboardBaseUrl(resolved);
        if (resolved) {
          saveWebDashboardUrlToLocalStorage(resolved);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [dashboardBaseUrlProp, proxyBaseUrl]);

    useEffect(() => {
      const resolved = resolveDevMenuClientId({ clientId: clientIdProp, getClientId });
      if (resolved) {
        setLaneClientId(resolved);
      }
    }, [clientIdProp, getClientId]);

    const setOpenSafe = useCallback(
      (next: boolean) => {
        setOpen(next);
        onOpenChange?.(next);
      },
      [onOpenChange]
    );

    const refresh = useCallback(async () => {
      if (!dashboardBaseUrl) {
        setError(
          'Set dashboardBaseUrl / proxyBaseUrl, or add <meta name="mockifyer-dashboard-url"> / /mockifyer.config.json (EXPO_PUBLIC_* inside node_modules is not inlined in Expo web exports).'
        );
        return;
      }
      const clientId = laneClientId.trim();
      if (!clientId) {
        setError(
          'clientId is required (prop, getClientId, meta mockifyer-client-id, or /mockifyer.config.json).'
        );
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const next = await loadLaneDevMenuSnapshot({
          dashboardBaseUrl,
          clientId,
        });
        setSnapshot(next);
        setDateInput(next.laneFixedDate ? next.laneFixedDate.slice(0, 10) : '');
        if (!next.clientLanesEnabled) {
          setMessage(
            'Client lanes are unavailable on this dashboard (need redis/sqlite provider).'
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Mockifyer lane state');
      } finally {
        setLoading(false);
      }
    }, [dashboardBaseUrl, laneClientId]);

    useEffect(() => {
      if (open) {
        void refresh();
      }
    }, [open, refresh]);

    // Keep the opt-in scenario badge current while the panel is closed
    // (when open, the panel refresh effect already loads state).
    useEffect(() => {
      if (!showScenarioBadge || open) {
        return;
      }
      void refresh();
      const timer = setInterval(() => {
        void refresh();
      }, SCENARIO_BADGE_POLL_MS);
      return () => {
        clearInterval(timer);
      };
    }, [showScenarioBadge, open, refresh]);

    useImperativeHandle(
      ref,
      () => ({
        open: () => setOpenSafe(true),
        close: () => setOpenSafe(false),
        toggle: () => setOpenSafe(!open),
        refresh,
      }),
      [open, refresh, setOpenSafe]
    );

    const applyClientId = useCallback(() => {
      const next = laneClientId.trim();
      if (!next) {
        setError('clientId cannot be empty');
        return;
      }
      setClientId?.(next);
      setMessage(`Using lane “${next}”.`);
      setError(null);
      void refresh();
    }, [laneClientId, refresh, setClientId]);

    const onSelectScenario = useCallback(
      async (scenario: string | null) => {
        if (!dashboardBaseUrl) {
          return;
        }
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
          await setLaneScenario({
            dashboardBaseUrl,
            clientId: laneClientId.trim(),
            scenario,
          });
          setMessage(
            scenario
              ? `Lane scenario → “${scenario}”.`
              : 'Lane scenario cleared — using real data (no scenario).'
          );
          await refresh();
        } catch (err) {
          const text =
            err instanceof DevMenuApiError && err.demoMode
              ? DEMO_MODE_FORBIDDEN_HINT
              : err instanceof Error
                ? err.message
                : 'Failed to set lane scenario';
          setError(text);
        } finally {
          setBusy(false);
        }
      },
      [dashboardBaseUrl, laneClientId, refresh]
    );

    const onUseRealData = useCallback(async () => {
      await onSelectScenario(null);
    }, [onSelectScenario]);

    const onApplyDate = useCallback(
      async (raw: string) => {
        if (!dashboardBaseUrl) {
          return;
        }
        setBusy(true);
        setError(null);
        setMessage(null);
        try {
          const { fixedDate } = await setLaneFixedDate({
            dashboardBaseUrl,
            clientId: laneClientId.trim(),
            fixedDate: raw,
            scenario: snapshot?.activeScenario,
          });
          setMessage(
            fixedDate
              ? `Lane date → ${fixedDate.slice(0, 10)} (getCurrentDate synced).`
              : 'Lane date cleared (real / scenario time).'
          );
          await refresh();
        } catch (err) {
          const text =
            err instanceof DevMenuApiError && err.demoMode
              ? DEMO_MODE_FORBIDDEN_HINT
              : err instanceof Error
                ? err.message
                : 'Failed to set lane date';
          setError(text);
        } finally {
          setBusy(false);
        }
      },
      [dashboardBaseUrl, laneClientId, refresh, snapshot?.activeScenario]
    );

    const onClearDate = useCallback(async () => {
      await onApplyDate('');
      setDateInput('');
    }, [onApplyDate]);

    const onOpenDashboard = useCallback(async () => {
      if (!dashboardBaseUrl) {
        setError('dashboardBaseUrl is required to open the dashboard.');
        return;
      }
      try {
        const url = clientLaneSettingsUrl(dashboardBaseUrl, laneClientId.trim());
        await Linking.openURL(url);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not open dashboard URL');
      }
    }, [dashboardBaseUrl, laneClientId]);

    const openFromBadge = useCallback(() => {
      setOpenSafe(true);
    }, [setOpenSafe]);

    const badgeHandlers =
      badgeGesture === 'tap'
        ? { onPress: openFromBadge }
        : { onLongPress: openFromBadge };

    return (
      <>
        {badgeVisible ? (
          <View
            pointerEvents="box-none"
            style={[styles.badgeAnchor, badgePositionStyle(badgePosition)]}
          >
            <Pressable
              {...badgeHandlers}
              accessibilityRole="button"
              accessibilityLabel="Open Mockifyer dev menu"
              hitSlop={8}
              style={styles.badge}
              testID={`${testID}-badge`}
            >
              <Text style={styles.badgeLabel}>{badgeLabel}</Text>
            </Pressable>
          </View>
        ) : null}

        {showScenarioBadge ? (
          <SafeAreaView
            pointerEvents="box-none"
            style={[
              styles.scenarioBadgeSafe,
              badgePositionStyle(scenarioBadgePosition),
            ]}
          >
            <Pressable
              onPress={openFromBadge}
              accessibilityRole="button"
              accessibilityLabel={`Mockifyer scenario: ${scenarioBadgeLabel}. Open Dev Menu.`}
              hitSlop={8}
              style={[
                styles.scenarioBadge,
                {
                  backgroundColor: scenarioBadgeColors.backgroundColor,
                  borderColor: scenarioBadgeColors.borderColor,
                },
              ]}
              testID={`${testID}-scenario-badge`}
            >
              <Text
                style={[
                  styles.scenarioBadgeLabel,
                  { color: scenarioBadgeColors.textColor },
                ]}
                numberOfLines={1}
              >
                {scenarioBadgeLabel}
              </Text>
            </Pressable>
          </SafeAreaView>
        ) : null}

        <Modal
          visible={open}
          animationType="slide"
          transparent
          onRequestClose={() => setOpenSafe(false)}
        >
          <View style={styles.modalRoot} testID={`${testID}-panel`}>
            <Pressable style={styles.backdrop} onPress={() => setOpenSafe(false)} />
            <View style={styles.sheet}>
              <View style={styles.sheetHeader}>
                <Text style={styles.title}>Mockifyer</Text>
                <Pressable onPress={() => setOpenSafe(false)} hitSlop={8}>
                  <Text style={styles.close}>Close</Text>
                </Pressable>
              </View>
              <Text style={styles.subtitle}>
                Hosted client lane controls · demo dashboards allow lane scenario/date only
              </Text>

              <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={styles.section}>Client lane</Text>
                <TextInput
                  style={styles.input}
                  value={laneClientId}
                  onChangeText={setLaneClientId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="clientId"
                  placeholderTextColor={COLORS.muted}
                  editable={!busy}
                />
                <View style={styles.row}>
                  <Pressable
                    style={[styles.button, busy && styles.disabled]}
                    disabled={busy}
                    onPress={applyClientId}
                  >
                    <Text style={styles.buttonLabel}>Use lane</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.buttonGhost, (busy || loading) && styles.disabled]}
                    disabled={busy || loading}
                    onPress={() => void refresh()}
                  >
                    <Text style={styles.buttonGhostLabel}>Refresh</Text>
                  </Pressable>
                </View>

                {loading ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator color={COLORS.accent} />
                    <Text style={styles.hint}>Loading lane state…</Text>
                  </View>
                ) : null}

                <Text style={styles.section}>Scenarios</Text>
                <Text style={styles.hint} testID={`${testID}-active-scenario`}>
                  Active: {scenarioBadgeLabel}
                  {snapshot?.globalScenario &&
                  snapshot.globalScenario !== snapshot.activeScenario
                    ? ` · global ${snapshot.globalScenario}`
                    : ''}
                </Text>
                <View style={styles.chipWrap}>
                  {(snapshot?.scenarios ?? []).map((name) => {
                    const active = name === snapshot?.activeScenario;
                    return (
                      <Pressable
                        key={name}
                        disabled={busy || !snapshot?.clientLanesEnabled}
                        onPress={() => void onSelectScenario(name)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
                          {name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  style={[
                    styles.buttonGhost,
                    (busy || !snapshot?.clientLanesEnabled || onRealData) &&
                      styles.disabled,
                  ]}
                  disabled={busy || !snapshot?.clientLanesEnabled || onRealData}
                  onPress={() => void onUseRealData()}
                  testID={`${testID}-use-real-data`}
                >
                  <Text style={styles.buttonGhostLabel}>
                    Use real data (no scenario)
                  </Text>
                </Pressable>
                <Text style={styles.hint}>
                  Clears this client’s lane assignment so traffic is unscoped
                  (live API under strict lanes). Does not change the global
                  scenario.
                </Text>

                <Text style={styles.section}>Lane date</Text>
                <Text style={styles.hint}>
                  Effective getCurrentDate():{' '}
                  {snapshot?.currentDate ? snapshot.currentDate.slice(0, 19) : '—'}
                  {snapshot?.laneFixedDate
                    ? ` · fixed ${snapshot.laneFixedDate.slice(0, 10)}`
                    : ' · real / scenario time'}
                </Text>
                <TextInput
                  style={styles.input}
                  value={dateInput}
                  onChangeText={setDateInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.muted}
                  editable={!busy}
                />
                <View style={styles.chipWrap}>
                  <Pressable
                    style={styles.chip}
                    disabled={busy}
                    onPress={() => {
                      const today = shiftCalendarDays(0);
                      setDateInput(today);
                      void onApplyDate(today);
                    }}
                  >
                    <Text style={styles.chipLabel}>Today</Text>
                  </Pressable>
                  <Pressable
                    style={styles.chip}
                    disabled={busy}
                    onPress={() => {
                      const d = shiftCalendarDays(1);
                      setDateInput(d);
                      void onApplyDate(d);
                    }}
                  >
                    <Text style={styles.chipLabel}>+1 day</Text>
                  </Pressable>
                  <Pressable
                    style={styles.chip}
                    disabled={busy}
                    onPress={() => {
                      const d = shiftCalendarDays(7);
                      setDateInput(d);
                      void onApplyDate(d);
                    }}
                  >
                    <Text style={styles.chipLabel}>+7 days</Text>
                  </Pressable>
                </View>
                <View style={styles.row}>
                  <Pressable
                    style={[styles.button, (busy || !dateInput.trim()) && styles.disabled]}
                    disabled={busy || !dateInput.trim()}
                    onPress={() => void onApplyDate(dateInput)}
                  >
                    <Text style={styles.buttonLabel}>Set date</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.buttonGhost, busy && styles.disabled]}
                    disabled={busy}
                    onPress={() => void onClearDate()}
                  >
                    <Text style={styles.buttonGhostLabel}>Reset to real time</Text>
                  </Pressable>
                </View>

                {showDashboardUrlUi ? (
                  <>
                    <Text style={styles.section}>Dashboard</Text>
                    <Pressable
                      style={[styles.button, !dashboardBaseUrl && styles.disabled]}
                      disabled={!dashboardBaseUrl}
                      onPress={() => void onOpenDashboard()}
                      testID={`${testID}-open-dashboard`}
                    >
                      <Text style={styles.buttonLabel}>Open lane settings</Text>
                    </Pressable>
                    {dashboardBaseUrl ? (
                      <Text
                        style={styles.hint}
                        numberOfLines={2}
                        testID={`${testID}-dashboard-url`}
                      >
                        {clientLaneSettingsUrl(
                          dashboardBaseUrl,
                          laneClientId.trim() || undefined
                        )}
                      </Text>
                    ) : null}
                  </>
                ) : null}

                {extraItems && extraItems.length > 0 ? (
                  <>
                    <Text style={styles.section}>App settings</Text>
                    {extraItems.map((item, index) => (
                      <ExtraRow
                        key={item.id ?? `${item.label}-${index}`}
                        item={item}
                        busy={busy}
                      />
                    ))}
                  </>
                ) : null}

                {error ? <Text style={styles.error}>{error}</Text> : null}
                {message ? <Text style={styles.ok}>{message}</Text> : null}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </>
    );
  }
);

MockifyerDevMenu.displayName = 'MockifyerDevMenu';

const styles = StyleSheet.create({
  badgeAnchor: {
    position: 'absolute',
    zIndex: 9999,
    elevation: 12,
  },
  badge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.badge,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(10,18,16,0.35)',
  },
  badgeLabel: {
    color: COLORS.badgeText,
    fontWeight: '700',
    fontSize: 16,
  },
  scenarioBadgeSafe: {
    position: 'absolute',
    zIndex: 9998,
    elevation: 11,
    maxWidth: '78%',
  },
  scenarioBadge: {
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  scenarioBadgeLabel: {
    fontWeight: '700',
    fontSize: 12,
    letterSpacing: 0.2,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    maxHeight: '88%',
    backgroundColor: COLORS.panel,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 20,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: COLORS.foam,
    fontSize: 22,
    fontWeight: '700',
  },
  close: {
    color: COLORS.accent,
    fontSize: 16,
    fontWeight: '600',
  },
  subtitle: {
    color: COLORS.muted,
    fontSize: 13,
    marginTop: 4,
    marginBottom: 8,
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingBottom: 24,
    gap: 8,
  },
  section: {
    color: COLORS.warn,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 12,
  },
  hint: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.foam,
    fontSize: 16,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  button: {
    backgroundColor: COLORS.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  buttonLabel: {
    color: COLORS.badgeText,
    fontWeight: '700',
  },
  buttonGhost: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  buttonGhostLabel: {
    color: COLORS.foam,
    fontWeight: '600',
  },
  smallButton: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  smallButtonLabel: {
    color: COLORS.foam,
    fontWeight: '600',
    fontSize: 13,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  chipActive: {
    borderColor: COLORS.accent,
    backgroundColor: 'rgba(61,220,151,0.16)',
  },
  chipLabel: {
    color: COLORS.foam,
    fontWeight: '600',
  },
  chipLabelActive: {
    color: COLORS.accent,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  extraRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
  },
  extraCopy: {
    flex: 1,
    gap: 2,
  },
  rowLabel: {
    color: COLORS.foam,
    fontSize: 15,
    fontWeight: '600',
  },
  error: {
    color: COLORS.danger,
    fontWeight: '600',
    marginTop: 8,
  },
  ok: {
    color: COLORS.accent,
    fontWeight: '600',
    marginTop: 8,
  },
  disabled: {
    opacity: 0.45,
  },
});
