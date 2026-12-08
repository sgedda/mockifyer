/**
 * Test that hop-context.browser.ts exports setHopContextProvider and getRegisteredHopContext.
 * These are required for worker/browser network event emission with waitUntil.
 */

describe('hop-context browser exports', () => {
  it('should export setHopContextProvider under browser conditions', async () => {
    // Dynamically import to ensure we get the browser build
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    expect(typeof hopContext.setHopContextProvider).toBe('function');
  });

  it('should export getRegisteredHopContext under browser conditions', async () => {
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    expect(typeof hopContext.getRegisteredHopContext).toBe('function');
  });

  it('should allow setting and getting hop context provider', async () => {
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    const mockProvider = () => ({
      inboundClientId: 'test-client',
      correlation: {
        requestId: 'req-123',
        parentRequestId: 'parent-456',
      },
    });

    // Set provider
    hopContext.setHopContextProvider(mockProvider);
    
    // Get context
    const context = hopContext.getRegisteredHopContext();
    
    expect(context).toBeDefined();
    expect(context?.inboundClientId).toBe('test-client');
    expect(context?.correlation?.requestId).toBe('req-123');
    expect(context?.correlation?.parentRequestId).toBe('parent-456');
    
    // Clean up
    hopContext.setHopContextProvider(null);
  });

  it('should return undefined when no provider is registered', async () => {
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    // Clear provider
    hopContext.setHopContextProvider(null);
    
    const context = hopContext.getRegisteredHopContext();
    
    expect(context).toBeUndefined();
  });

  it('should share provider registry across browser builds via Symbol', async () => {
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    const provider1 = () => ({ inboundClientId: 'provider-1' });
    const provider2 = () => ({ inboundClientId: 'provider-2' });

    // Set first provider
    hopContext.setHopContextProvider(provider1);
    expect(hopContext.getRegisteredHopContext()?.inboundClientId).toBe('provider-1');

    // Replace with second provider
    hopContext.setHopContextProvider(provider2);
    expect(hopContext.getRegisteredHopContext()?.inboundClientId).toBe('provider-2');

    // Clean up
    hopContext.setHopContextProvider(null);
  });

  it('should expose executionContext.waitUntil from worker hop context', async () => {
    const hopContext = await import('@sgedda/mockifyer-core/utils/hop-context.browser');
    
    const waitUntilCalls: Promise<unknown>[] = [];
    const mockWaitUntil = (promise: Promise<unknown>) => {
      waitUntilCalls.push(promise);
    };

    const mockProvider = () => ({
      executionContext: {
        waitUntil: mockWaitUntil,
      },
    });

    hopContext.setHopContextProvider(mockProvider);
    
    const context = hopContext.getRegisteredHopContext();
    
    expect(context?.executionContext?.waitUntil).toBe(mockWaitUntil);
    
    // Simulate using waitUntil
    if (context?.executionContext?.waitUntil) {
      const promise = Promise.resolve('test');
      context.executionContext.waitUntil(promise);
      expect(waitUntilCalls).toContain(promise);
    }
    
    // Clean up
    hopContext.setHopContextProvider(null);
  });
});
