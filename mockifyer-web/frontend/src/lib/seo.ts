// Import shared SEO configuration (single source of truth)
import {
  SITE_URL,
  SITE_NAME,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  PAGE_SEO,
  formatPageTitle,
  type PageSeoConfig,
} from './seo-config'

// Re-export for use by other modules
export {
  SITE_URL,
  SITE_NAME,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  PAGE_SEO,
  formatPageTitle,
  type PageSeoConfig,
}

export const DEFAULT_KEYWORDS = [
  'API mocking',
  'HTTP mock',
  'record and replay',
  'axios mock',
  'fetch mock',
  'Node.js testing',
  'deterministic testing',
  'GraphQL mock',
  'integration testing',
  'mock server',
].join(', ')

export const HERO_TAGLINE =
  'Deterministic test state that doesn\'t drift. Record API responses, switch between scenario worlds, and eliminate flaky tests caused by stale data and moving dates.'

export const TWITTER_HANDLE = '@sgedda'

export const AUTHOR_NAME = 'Sebastian Gedda'
export const AUTHOR_GITHUB = 'https://github.com/sgedda'
export const AUTHOR_DEVTO = 'https://dev.to/sgedda'
export const AUTHOR_LINKEDIN = 'https://www.linkedin.com/in/sgedda/'
export const AUTHOR_MEDIUM = 'https://medium.com/@sgedda'
export const AUTHOR_SAME_AS = [
  AUTHOR_GITHUB,
  AUTHOR_DEVTO,
  AUTHOR_LINKEDIN,
  AUTHOR_MEDIUM,
] as const
export const AUTHOR_JOB_TITLE = 'Full-stack Software Engineer'
/** Short Person description for /about JSON-LD (RN/Expo-first positioning). */
export const AUTHOR_PERSON_DESCRIPTION =
  'Full-stack software engineer in Stockholm. Builds and maintains Mockifyer, primarily for React Native and Expo, also for web and Node.'

/** Committed public portrait assets (do not hotlink GitHub avatars). */
export const AUTHOR_PHOTO_PATH = '/images/sebastian-gedda.jpg'
export const AUTHOR_PHOTO_WEBP_PATH = '/images/sebastian-gedda.webp'
/** Display size for the round portrait on /about (96–128px). */
export const AUTHOR_PHOTO_DISPLAY_SIZE = 112

export const OG_IMAGE_URL = `${SITE_URL}/og-image.png`

/** Google Search Console — HTML tag verification for mockifyer.dev */
export const GOOGLE_SITE_VERIFICATION_META = 'za4sE0woq42QVV2_O1lCpLPr7gk806c4CTNGvSpK0Mc'

export const NOT_FOUND_SEO: PageSeoConfig = {
  title: 'Page Not Found - Mockifyer',
  description: 'The page you are looking for does not exist.',
  path: '/404', // Prevent canonical from falling back to homepage
  noIndex: true,
}

export function getPageSeo(pathname: string): PageSeoConfig | undefined {
  const normalized = pathname.replace(/\/index\.html$/, '').replace(/\/$/, '') || '/'
  return PAGE_SEO[normalized]
}

export function absoluteUrl(path = '/'): string {
  if (path === '/') {
    return SITE_URL
  }
  return `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

/** Shared Person node for SoftwareApplication.author and related schema. */
export function buildAuthorPersonNode(options?: {
  url?: string
  includeJobTitle?: boolean
  includeHomeLocation?: boolean
}): Record<string, unknown> {
  const person: Record<string, unknown> = {
    '@type': 'Person',
    name: AUTHOR_NAME,
    url: options?.url ?? AUTHOR_GITHUB,
    sameAs: [...AUTHOR_SAME_AS],
  }
  if (options?.includeJobTitle) {
    person.jobTitle = AUTHOR_JOB_TITLE
  }
  if (options?.includeHomeLocation) {
    person.homeLocation = {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Stockholm',
        addressCountry: 'SE',
      },
    }
  }
  return person
}

/** Person JSON-LD for the /about page (creator profile). */
export function buildCreatorPersonJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    ...buildAuthorPersonNode({
      url: absoluteUrl('/about'),
      includeJobTitle: true,
      includeHomeLocation: true,
    }),
    description: AUTHOR_PERSON_DESCRIPTION,
    image: absoluteUrl(AUTHOR_PHOTO_PATH),
  }
}

export function buildSoftwareApplicationJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    url: SITE_URL,
    image: OG_IMAGE_URL,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Node.js',
    description: DEFAULT_DESCRIPTION,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    author: buildAuthorPersonNode(),
    codeRepository: 'https://github.com/sgedda/mockifyer',
    keywords: DEFAULT_KEYWORDS,
  }
}

/** FAQPage schema for homepage — helps search and AI answer engines. */
export function buildFaqPageJsonLd(
  items: Array<{ question: string; answer: string }>,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  }
}

/** TechArticle schema for guide pages. */
export function buildTechArticleJsonLd(config: PageSeoConfig): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: config.title,
    description: config.description,
    url: absoluteUrl(config.path),
    author: buildAuthorPersonNode(),
    publisher: {
      '@type': 'Organization',
      name: SITE_NAME,
      url: SITE_URL,
    },
    mainEntityOfPage: absoluteUrl(config.path),
  }
}
