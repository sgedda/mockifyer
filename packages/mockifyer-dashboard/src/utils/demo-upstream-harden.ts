/**
 * Demo-mode upstream harden: visitors may add or tighten domain-path upstream
 * blocks, but must never loosen them.
 *
 * Policy (documented choice):
 * - Safe parts of a request still apply (mock import, new allowUpstream:false rules).
 * - Loosening changes are stripped / refused with a clear message in
 *   `rejected` (import) or HTTP 403 (single domain-path-rules mutation that only loosens).
 * - Replace imports cannot wipe existing allowUpstream:false rules — those keys are kept.
 * - Scenario proxy `allowUpstream` may not flip from false → true (or be cleared to default true).
 * - Scenarios that carry any allowUpstream:false block (scenario-level or domain-path)
 *   cannot be deleted or renamed (delete+recreate / rename-away would drop blocks).
 * - Clear-mocks and POST /api/demo/reset are unaffected (rules stay / baseline restores).
 */

import type { DomainPathRule, DomainPathRulesMap } from '@sgedda/mockifyer-core';

export const DEMO_UPSTREAM_LOOSEN_MESSAGE =
  'Demo mode: upstream blocks can only be added or tightened. Removing a domain-path rule, setting allowUpstream:true, or flipping scenario allowUpstream from false to true is not allowed.';

export function isDomainPathUpstreamBlock(
  rule: DomainPathRule | null | undefined
): boolean {
  return rule != null && rule.allowUpstream === false;
}

/**
 * True when the scenario has any allowUpstream:false protection — either the
 * scenario-level proxy setting or at least one domain-path rule.
 */
export function scenarioHasProtectedUpstreamBlocks(input: {
  domainPathRules?: DomainPathRulesMap | null;
  scenarioAllowUpstream?: boolean | null;
}): boolean {
  if (input.scenarioAllowUpstream === false) {
    return true;
  }
  const rules = input.domainPathRules ?? {};
  return Object.values(rules).some((rule) => isDomainPathUpstreamBlock(rule));
}

export type DemoScenarioStructuralVerb = 'delete' | 'rename';

/**
 * Refuse delete/rename of a scenario that still carries upstream blocks in demo mode.
 * Returns null when allowed.
 */
export function demoModeScenarioStructuralMutationError(
  hasProtectedUpstreamBlocks: boolean,
  verb: DemoScenarioStructuralVerb
): string | null {
  if (!hasProtectedUpstreamBlocks) {
    return null;
  }
  const action = verb === 'delete' ? 'deleted' : 'renamed';
  return `${DEMO_UPSTREAM_LOOSEN_MESSAGE} (refused: scenario with allowUpstream:false block(s) cannot be ${action})`;
}

function normalizeDomainPathKey(domainPath: string): string {
  return domainPath.trim().replace(/^\/+|\/+$/g, '');
}

/**
 * Validate a single POST /api/mocks/domain-path-rules mutation in demo mode.
 * Returns null when allowed; otherwise an error string for a 403 body.
 */
export function demoModeDomainPathRuleMutationError(
  existingRule: DomainPathRule | undefined,
  nextRule: DomainPathRule | null
): string | null {
  if (nextRule === null) {
    if (existingRule) {
      return `${DEMO_UPSTREAM_LOOSEN_MESSAGE} (refused: remove rule)`;
    }
    return null;
  }

  if (isDomainPathUpstreamBlock(existingRule) && nextRule.allowUpstream !== false) {
    return `${DEMO_UPSTREAM_LOOSEN_MESSAGE} (refused: loosen or drop allowUpstream:false)`;
  }

  if (nextRule.allowUpstream === true && !isDomainPathUpstreamBlock(existingRule)) {
    // Explicit allow is a loosen relative to parent/scenario blocks.
    if (existingRule?.allowUpstream !== true) {
      return `${DEMO_UPSTREAM_LOOSEN_MESSAGE} (refused: set allowUpstream:true)`;
    }
  }

  return null;
}

/**
 * Merge proposed domain-path rules under demo mode.
 * Existing upstream blocks are always retained; proposed may add new blocks or
 * tighten; removals / allowUpstream:true flips are listed in `rejected`.
 */
export function mergeDomainPathRulesForDemoMode(
  existing: DomainPathRulesMap,
  proposed: DomainPathRulesMap | null | undefined
): { rules: DomainPathRulesMap; rejected: string[] } {
  const rejected: string[] = [];
  const result: DomainPathRulesMap = { ...existing };

  if (proposed == null) {
    // Clear / null proposed would wipe blocks — keep existing, reject wipe.
    for (const [key, rule] of Object.entries(existing)) {
      if (isDomainPathUpstreamBlock(rule)) {
        rejected.push(`refused clear/replace that would remove block "${key}"`);
      }
    }
    if (Object.keys(existing).length > 0 && rejected.length === 0) {
      rejected.push('refused clearing domain-path rules in demo mode');
    }
    return { rules: result, rejected };
  }

  const proposedKeys = new Set(
    Object.keys(proposed).map((k) => normalizeDomainPathKey(k)).filter(Boolean)
  );

  for (const [rawKey, existingRule] of Object.entries(existing)) {
    const key = normalizeDomainPathKey(rawKey);
    if (!key) continue;
    if (!proposedKeys.has(key) && isDomainPathUpstreamBlock(existingRule)) {
      rejected.push(`refused remove block "${key}" (kept)`);
      // already in result via spread
    }
  }

  for (const [rawKey, proposedRule] of Object.entries(proposed)) {
    const key = normalizeDomainPathKey(rawKey);
    if (!key || !proposedRule) continue;

    const existingRule = result[key] ?? existing[rawKey];
    if (isDomainPathUpstreamBlock(existingRule)) {
      if (proposedRule.allowUpstream === true) {
        rejected.push(`refused allowUpstream:true on blocked path "${key}"`);
        result[key] = {
          ...existingRule,
          ...proposedRule,
          allowUpstream: false,
        };
        continue;
      }
      result[key] = {
        ...existingRule,
        ...proposedRule,
        allowUpstream: false,
      };
      continue;
    }

    if (proposedRule.allowUpstream === true) {
      rejected.push(`refused allowUpstream:true on "${key}"`);
      if (existingRule) {
        result[key] = existingRule;
      } else {
        // Skip adding an explicit allow rule.
        delete result[key];
      }
      continue;
    }

    result[key] = { ...proposedRule };
  }

  // Ensure every existing block key still present with allowUpstream:false
  for (const [rawKey, existingRule] of Object.entries(existing)) {
    const key = normalizeDomainPathKey(rawKey);
    if (!key || !isDomainPathUpstreamBlock(existingRule)) continue;
    const current = result[key];
    if (!current || current.allowUpstream !== false) {
      result[key] = { ...existingRule, allowUpstream: false };
    }
  }

  return { rules: result, rejected };
}

export type DemoProxyAllowDecision =
  | { apply: true; allowUpstream: boolean; rejected: string[] }
  | { apply: false; rejected: string[] };

/**
 * Decide how to apply bundle proxyConfig.allowUpstream in demo mode.
 * `existingAllowUpstream === false` must not become true; deleting config
 * (null) would default to true and is also refused when currently blocked.
 */
export function resolveDemoProxyAllowUpstream(input: {
  existingAllowUpstream: boolean | undefined;
  /** undefined = field omitted from apply; null = explicit clear */
  proposed: { allowUpstream: boolean } | null | undefined;
}): DemoProxyAllowDecision {
  const rejected: string[] = [];
  const existingBlocked = input.existingAllowUpstream === false;

  if (input.proposed === undefined) {
    return { apply: false, rejected };
  }

  if (input.proposed === null) {
    if (existingBlocked) {
      rejected.push('refused clearing proxyConfig while scenario allowUpstream is false');
      return { apply: false, rejected };
    }
    return { apply: true, allowUpstream: true, rejected };
  }

  if (existingBlocked && input.proposed.allowUpstream === true) {
    rejected.push('refused flipping scenario allowUpstream from false to true');
    return { apply: true, allowUpstream: false, rejected };
  }

  return {
    apply: true,
    allowUpstream: input.proposed.allowUpstream,
    rejected,
  };
}
