/**
 * Proxy envelope requestMatching (ignoreQueryParams) + parse/serialize round-trip.
 */
import {
  buildDashboardProxyEnvelope,
  buildProxyRequestMatching,
  parseProxyRequestMatching,
  serializeIgnoreQueryParamPattern,
  serializeIgnoreQueryParamsForProxy,
  generateRequestKey,
  shouldIgnoreQueryParam,
} from '@sgedda/mockifyer-core';

describe('proxy requestMatching', () => {
  it('serializes RegExp ignore patterns as /pattern/flags strings', () => {
    expect(serializeIgnoreQueryParamPattern(/^utm_/i)).toBe('/^utm_/i');
    expect(serializeIgnoreQueryParamPattern('lat')).toBe('lat');
    expect(serializeIgnoreQueryParamsForProxy(['lon', /^_/])).toEqual(['lon', '/^_/']);
  });

  it('buildProxyRequestMatching omits empty lists', () => {
    expect(buildProxyRequestMatching()).toBeUndefined();
    expect(buildProxyRequestMatching({ ignoreQueryParams: [] })).toBeUndefined();
    expect(buildProxyRequestMatching({ ignoreQueryParams: ['lat', 'lon'] })).toEqual({
      ignoreQueryParams: ['lat', 'lon'],
    });
  });

  it('parseProxyRequestMatching validates string arrays and ignores junk', () => {
    expect(parseProxyRequestMatching(undefined)).toBeUndefined();
    expect(parseProxyRequestMatching({ ignoreQueryParams: 'lat' })).toBeUndefined();
    expect(
      parseProxyRequestMatching({ ignoreQueryParams: ['lat', 1, '', '  lon  ', null] })
    ).toEqual({ ignoreQueryParams: ['lat', 'lon'] });
  });

  it('round-trips RegExp string form through shouldIgnoreQueryParam', () => {
    const serialized = serializeIgnoreQueryParamsForProxy([/^lat$/i, 'lon'])!;
    const parsed = parseProxyRequestMatching({ ignoreQueryParams: serialized })!;
    expect(shouldIgnoreQueryParam('LAT', parsed.ignoreQueryParams)).toBe(true);
    expect(shouldIgnoreQueryParam('lon', parsed.ignoreQueryParams)).toBe(true);
    expect(shouldIgnoreQueryParam('city', parsed.ignoreQueryParams)).toBe(false);
  });

  it('includes requestMatching on the proxy envelope when ignoreQueryParams is set', () => {
    const envelope = buildDashboardProxyEnvelope({
      url: 'https://resfeber.app/api/weather?lat=38.722&lon=-9.139',
      method: 'GET',
      lane: 'demo',
      deviceId: undefined,
      requestId: undefined,
      parentRequestId: undefined,
      headers: {},
      body: null,
      scenario: undefined,
      recordOnMiss: false,
      recordResponses: false,
      strictLaneScenario: true,
      upstreamTlsInsecure: false,
      requestMatching: { ignoreQueryParams: ['lat', /^lon$/i] },
    });
    expect(envelope.requestMatching).toEqual({
      ignoreQueryParams: ['lat', '/^lon$/i'],
    });
  });

  it('omits requestMatching when absent (backward compatible)', () => {
    const envelope = buildDashboardProxyEnvelope({
      url: 'https://resfeber.app/api/weather?lat=1&lon=2',
      method: 'GET',
      lane: undefined,
      deviceId: undefined,
      requestId: undefined,
      parentRequestId: undefined,
      headers: {},
      body: null,
      scenario: undefined,
      recordOnMiss: undefined,
      recordResponses: false,
      strictLaneScenario: true,
      upstreamTlsInsecure: false,
    });
    expect(envelope.requestMatching).toBeUndefined();
  });

  it('generateRequestKey with ignore list matches different coordinates', () => {
    const lisbon = {
      method: 'GET',
      url: 'https://resfeber.app/api/weather?lat=38.722&lon=-9.139',
    };
    const istanbul = {
      method: 'GET',
      url: 'https://resfeber.app/api/weather?lat=41.008&lon=28.978',
    };
    const ignore = { ignoreQueryParams: ['lat', 'lon'] };
    expect(generateRequestKey(lisbon as any, ignore)).toBe(
      generateRequestKey(istanbul as any, ignore)
    );
    expect(generateRequestKey(lisbon as any)).not.toBe(generateRequestKey(istanbul as any));
  });
});
