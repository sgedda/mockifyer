/**
 * Similar match must see query params that live on the URL, not only request.queryParams.
 * Dashboard recordings store the query on request.url and leave queryParams empty.
 * Redis and the device filesystem provider used to ignore that string and replay
 * another resource's body when useSimilarMatch was on.
 */

import { RedisProvider } from '../packages/mockifyer-core/src/providers/redis-provider';
import { ExpoFileSystemProvider } from '../packages/mockifyer-core/src/providers/expo-filesystem-provider';
import { collectRequestQueryParams } from '../packages/mockifyer-core/src/utils/mock-matcher';
import type { MockData, StoredRequest } from '../packages/mockifyer-core/src/types';

jest.mock('expo-file-system');
jest.mock('../packages/mockifyer-core/src/utils/create-io-redis-client', () => ({
  resolveIoRedisClient: async () => (global as { __similarMatchRedis?: FakeRedis }).__similarMatchRedis,
}));

const mockFileSystem = jest.requireMock('expo-file-system');

interface FakeRedis {
  ping: () => Promise<string>;
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<string>;
  exists: (key: string) => Promise<number>;
  scard: (key: string) => Promise<number>;
  sismember: (key: string, member: string) => Promise<number>;
  sadd: (key: string, ...members: string[]) => Promise<number>;
  smembers: (key: string) => Promise<string[]>;
  srem: (key: string, ...members: string[]) => Promise<number>;
  mget: (...keys: string[]) => Promise<Array<string | null>>;
  quit: () => Promise<string>;
}

function createFakeRedis(): FakeRedis {
  const kv = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const setFor = (key: string): Set<string> => {
    let bucket = sets.get(key);
    if (!bucket) {
      bucket = new Set();
      sets.set(key, bucket);
    }
    return bucket;
  };
  return {
    ping: async () => 'PONG',
    get: async (key) => kv.get(key) ?? null,
    set: async (key, value) => {
      kv.set(key, value);
      return 'OK';
    },
    exists: async (key) => (kv.has(key) ? 1 : 0),
    scard: async (key) => setFor(key).size,
    sismember: async (key, member) => (setFor(key).has(member) ? 1 : 0),
    sadd: async (key, ...members) => {
      members.forEach((member) => setFor(key).add(member));
      return members.length;
    },
    smembers: async (key) => [...setFor(key)],
    srem: async (key, ...members) => {
      members.forEach((member) => setFor(key).delete(member));
      return members.length;
    },
    mget: async (...keys) => keys.map((key) => kv.get(key) ?? null),
    quit: async () => 'OK',
  };
}

function hotelMock(city: string, recordedAt: string): MockData {
  return {
    request: {
      method: 'GET',
      url: `https://api.test/hotels?city=${city}`,
      headers: {},
      queryParams: {},
    },
    response: {
      status: 200,
      data: { city },
      headers: {},
    },
    timestamp: recordedAt,
  };
}

describe('collectRequestQueryParams', () => {
  it('reads the URL search string when queryParams is empty', () => {
    expect(
      collectRequestQueryParams({
        url: 'https://api.test/hotels?city=bangkok&page=2',
        queryParams: {},
      })
    ).toEqual({ city: 'bangkok', page: '2' });
  });

  it('lets queryParams override the same key on the URL', () => {
    expect(
      collectRequestQueryParams({
        url: 'https://api.test/hotels?city=istanbul',
        queryParams: { city: 'bangkok' },
      })
    ).toEqual({ city: 'bangkok' });
  });
});

describe('RedisProvider similar match URL query', () => {
  let provider: RedisProvider;

  beforeEach(async () => {
    (global as { __similarMatchRedis?: FakeRedis }).__similarMatchRedis = createFakeRedis();
    provider = new RedisProvider({
      path: 'redis://127.0.0.1:6379',
      options: { useCentralizedScenario: false },
    });
    await provider.initialize();
    await provider.save(hotelMock('istanbul', '2024-01-01T00:00:00.000Z'));
    await provider.save(hotelMock('bangkok', '2024-06-01T00:00:00.000Z'));
  });

  it('does not replay a different city when the query is only on the URL', async () => {
    const request: StoredRequest = {
      method: 'GET',
      url: 'https://api.test/hotels?city=bangkok&page=2',
      headers: {},
      queryParams: {},
    };

    const matches = await provider.findAllForSimilarMatch(request, {
      queryParamsBehavior: 'strict',
    });

    expect(matches).toHaveLength(1);
    expect(matches[0].mockData.response.data).toEqual({ city: 'bangkok' });
  });
});

describe('ExpoFileSystemProvider similar match URL query', () => {
  function makeDir(listResult: Array<{ name: string; uri: string }> = []) {
    return {
      exists: true,
      create: jest.fn(),
      list: jest.fn().mockReturnValue(listResult),
      delete: jest.fn(),
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockFileSystem.Paths = {
      document: { uri: '/mock/document/dir/' },
      info: jest.fn().mockReturnValue({ exists: true, isDirectory: true, modificationTime: 1 }),
    };
  });

  it('does not replay a different city when the query is only on the URL', async () => {
    const istanbul = JSON.stringify(hotelMock('istanbul', '2024-01-01T00:00:00.000Z'));
    const bangkok = JSON.stringify(hotelMock('bangkok', '2024-06-01T00:00:00.000Z'));
    const files: Record<string, string> = {
      '/mock/document/dir/mock-data/default/istanbul.json': istanbul,
      '/mock/document/dir/mock-data/default/bangkok.json': bangkok,
    };
    const scenarioUri = '/mock/document/dir/mock-data/default';

    mockFileSystem.Directory = jest.fn().mockImplementation((uri: string) => {
      if (String(uri).replace(/\/+$/, '') === scenarioUri) {
        return makeDir([
          { name: 'istanbul.json', uri: `${scenarioUri}/istanbul.json` },
          { name: 'bangkok.json', uri: `${scenarioUri}/bangkok.json` },
        ]);
      }
      return makeDir();
    });
    mockFileSystem.File = jest.fn().mockImplementation((uri: string) => ({
      exists: Object.prototype.hasOwnProperty.call(files, uri),
      modificationTime: 1,
      text: jest.fn().mockResolvedValue(files[uri] ?? '{}'),
      write: jest.fn(),
      delete: jest.fn(),
    }));
    mockFileSystem.Paths.info = jest.fn().mockImplementation((uri: string) => {
      if (String(uri).includes('override')) {
        return { exists: false };
      }
      return { exists: true, isDirectory: !String(uri).endsWith('.json'), modificationTime: 1 };
    });

    const provider = new ExpoFileSystemProvider({ path: 'mock-data' });
    await provider.initialize();

    const request: StoredRequest = {
      method: 'GET',
      url: 'https://api.test/hotels?city=bangkok&page=2',
      headers: {},
      queryParams: {},
    };
    const matches = await provider.findAllForSimilarMatch(request, {
      queryParamsBehavior: 'strict',
    });

    expect(matches).toHaveLength(1);
    expect(matches[0].mockData.response.data).toEqual({ city: 'bangkok' });
    provider.close();
  });
});
