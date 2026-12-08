/**
 * Type-level + runtime coverage for body-only recorded fixtures.
 * Recorded format often uses `response.body` instead of `response.data`.
 */

import type { MockData, StoredResponse } from '@sgedda/mockifyer-core';
import { prepareMockResponseBody } from '@sgedda/mockifyer-core';

describe('StoredResponse body-only fixtures', () => {
  it('type-checks a body-only fixture without requiring data', () => {
    // Compile-time assertion: this assignment must succeed under tsc (no `as any`).
    const fixture: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/health',
        headers: {},
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { ok: true, service: 'pages' },
      },
      timestamp: '2024-06-01T12:00:00.000Z',
    };

    const response: StoredResponse = fixture.response;
    expect(response.data).toBeUndefined();
    expect(response.body).toEqual({ ok: true, service: 'pages' });
  });

  it('serves body when data is absent via prepareMockResponseBody', () => {
    const fixture: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/health',
        headers: {},
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { ok: true },
      },
      timestamp: '2024-06-01T12:00:00.000Z',
    };

    const prepared = prepareMockResponseBody(fixture, () => new Date('2024-06-01T12:00:00.000Z'));
    expect(prepared).toEqual({ ok: true });
  });

  it('prefers data over body when both are set', () => {
    const fixture: MockData = {
      request: {
        method: 'GET',
        url: 'https://api.example.com/health',
        headers: {},
      },
      response: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { from: 'data' },
        body: { from: 'body' },
      },
      timestamp: '2024-06-01T12:00:00.000Z',
    };

    const prepared = prepareMockResponseBody(fixture, () => new Date('2024-06-01T12:00:00.000Z'));
    expect(prepared).toEqual({ from: 'data' });
  });
});
