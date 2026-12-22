import {
  handleRouteScroll,
  isShareStateHash,
  parseLocationHash,
  scrollToHashTarget,
  scrollWindowToTop,
} from '../../frontend/src/lib/scroll-on-navigate';

describe('scroll-on-navigate', () => {
  describe('parseLocationHash', () => {
    it('returns null for empty hash', () => {
      expect(parseLocationHash('')).toBeNull();
      expect(parseLocationHash('#')).toBeNull();
    });

    it('returns the element id for a normal hash', () => {
      expect(parseLocationHash('#network')).toBe('network');
      expect(parseLocationHash('section')).toBe('section');
    });

    it('returns null for mock-data-generator share-state hashes', () => {
      expect(isShareStateHash('mdg1.abc')).toBe(true);
      expect(parseLocationHash('#mdg1.abc')).toBeNull();
    });
  });

  describe('scrollWindowToTop', () => {
    it('scrolls instantly to 0,0 and resets containers', () => {
      const scrollTo = jest.fn();
      const documentElement = { scrollTop: 120, scrollLeft: 4 };
      const body = { scrollTop: 80, scrollLeft: 2 };
      const scrollContainer = { scrollTop: 40, scrollLeft: 1 };

      scrollWindowToTop({ scrollTo, documentElement, body, scrollContainer });

      expect(scrollTo).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: 'instant',
      });
      expect(documentElement.scrollTop).toBe(0);
      expect(documentElement.scrollLeft).toBe(0);
      expect(body.scrollTop).toBe(0);
      expect(body.scrollLeft).toBe(0);
      expect(scrollContainer.scrollTop).toBe(0);
      expect(scrollContainer.scrollLeft).toBe(0);
    });
  });

  describe('scrollToHashTarget', () => {
    it('returns false when the target element is missing', () => {
      const scrollTo = jest.fn();
      const found = scrollToHashTarget('missing', {
        getElementById: () => null,
        scrollTo,
      });

      expect(found).toBe(false);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('scrolls instantly to the target with header offset', () => {
      const scrollTo = jest.fn();
      const element = {
        getBoundingClientRect: () => ({ top: 200 }),
      } as HTMLElement;

      const found = scrollToHashTarget('network', {
        getElementById: (id) => (id === 'network' ? element : null),
        scrollTo,
        pageYOffset: 100,
        headerOffset: 64,
      });

      expect(found).toBe(true);
      // 200 (rect.top) + 100 (pageYOffset) - 64 (header) = 236
      expect(scrollTo).toHaveBeenCalledWith({
        top: 236,
        left: 0,
        behavior: 'instant',
      });
    });
  });

  describe('handleRouteScroll', () => {
    it('scrolls to top when there is no hash', () => {
      const scrollToTop = jest.fn();
      const scrollToHash = jest.fn();

      const cleanup = handleRouteScroll({
        hash: '',
        scrollToTop,
        scrollToHash,
      });

      expect(scrollToTop).toHaveBeenCalledTimes(1);
      expect(scrollToHash).not.toHaveBeenCalled();
      cleanup();
    });

    it('ignores share-state hashes without scrolling', () => {
      const scrollToTop = jest.fn();
      const scrollToHash = jest.fn();

      const cleanup = handleRouteScroll({
        hash: '#mdg1.payload',
        scrollToTop,
        scrollToHash,
      });

      expect(scrollToTop).not.toHaveBeenCalled();
      expect(scrollToHash).not.toHaveBeenCalled();
      cleanup();
    });

    it('scrolls to the hash target when present', () => {
      const scrollToTop = jest.fn();
      const scrollToHash = jest.fn().mockReturnValue(true);

      const cleanup = handleRouteScroll({
        hash: '#network',
        scrollToTop,
        scrollToHash,
      });

      expect(scrollToHash).toHaveBeenCalledWith('network');
      expect(scrollToTop).not.toHaveBeenCalled();
      cleanup();
    });

    it('retries lazy hash targets then falls back to top', () => {
      jest.useFakeTimers();
      const scrollToTop = jest.fn();
      const scrollToHash = jest.fn().mockReturnValue(false);
      const scheduled: Array<() => void> = [];

      const cleanup = handleRouteScroll({
        hash: '#lazy-section',
        scrollToTop,
        scrollToHash,
        maxAttempts: 3,
        retryMs: 10,
        scheduleRetry: (fn) => {
          scheduled.push(fn);
          return 1 as unknown as ReturnType<typeof setTimeout>;
        },
        clearRetry: jest.fn(),
      });

      // First attempt is synchronous and fails
      expect(scrollToHash).toHaveBeenCalledTimes(1);
      expect(scrollToTop).not.toHaveBeenCalled();

      // Drain retries
      while (scheduled.length > 0) {
        const next = scheduled.shift();
        next?.();
      }

      expect(scrollToHash).toHaveBeenCalledTimes(3);
      expect(scrollToTop).toHaveBeenCalledTimes(1);
      cleanup();
      jest.useRealTimers();
    });

    it('cancels pending retries on cleanup', () => {
      const clearRetry = jest.fn();
      const scrollToTop = jest.fn();
      const scrollToHash = jest.fn().mockReturnValue(false);
      let scheduledFn: (() => void) | undefined;
      const timeoutId = 99 as unknown as ReturnType<typeof setTimeout>;

      const cleanup = handleRouteScroll({
        hash: '#slow',
        scrollToTop,
        scrollToHash,
        maxAttempts: 5,
        retryMs: 25,
        scheduleRetry: (fn) => {
          scheduledFn = fn;
          return timeoutId;
        },
        clearRetry,
      });

      expect(scrollToHash).toHaveBeenCalledTimes(1);
      expect(scheduledFn).toBeDefined();
      cleanup();
      expect(clearRetry).toHaveBeenCalledWith(timeoutId);

      // A late retry must not scroll after cancel
      scheduledFn?.();
      expect(scrollToHash).toHaveBeenCalledTimes(1);
      expect(scrollToTop).not.toHaveBeenCalled();
    });
  });
});
