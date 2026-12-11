/**
 * Re-export the public Atlas scrubber from `@sgedda/mockifyer-core/playwright`
 * so existing e2e + unit tests keep the same import path.
 */
export {
  scrubNetworkEvent,
  scrubObjectSecrets,
  scrubUrlSecrets,
  isSecretParamName,
} from '@sgedda/mockifyer-core/playwright';
