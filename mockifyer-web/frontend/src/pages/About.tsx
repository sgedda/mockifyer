import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  Github,
  Linkedin,
  Mail,
  Newspaper,
  Package,
  Rocket,
} from 'lucide-react'
import {
  AUTHOR_DEVTO,
  AUTHOR_GITHUB,
  AUTHOR_LINKEDIN,
  AUTHOR_MEDIUM,
  AUTHOR_NAME,
  AUTHOR_PHOTO_DISPLAY_SIZE,
  AUTHOR_PHOTO_PATH,
  AUTHOR_PHOTO_WEBP_PATH,
} from '@/lib/seo'

const GITHUB_REPO = 'https://github.com/sgedda/mockifyer'

const FOCUS_AREAS = [
  'React Native & Expo',
  'Node.js',
  '.NET',
  'OIDC & passkeys',
] as const

const PROJECT_POINTS = [
  'It intercepts fetch and axios in the JavaScript runtime, so it runs on simulators and real devices without a service worker or native proxy setup.',
  'The local dashboard can switch scenarios on a running device or simulator.',
  'Date control helps keep Maestro E2E runs stable.',
] as const

export default function About() {
  return (
    <div className="mx-auto max-w-[1200px] px-5 py-16 space-y-12">
      <header>
        <Link to="/">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Home
          </Button>
        </Link>
        <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">
          About Mockifyer and its creator
        </h1>
        <p className="text-muted-foreground mt-4 text-lg max-w-3xl">
          Who builds Mockifyer, and how to get started with the project.
        </p>
      </header>

      <section className="flex flex-col sm:flex-row gap-6 sm:gap-8 max-w-3xl items-start">
        <picture className="shrink-0">
          <source srcSet={AUTHOR_PHOTO_WEBP_PATH} type="image/webp" />
          <img
            src={AUTHOR_PHOTO_PATH}
            alt="Sebastian Gedda"
            width={AUTHOR_PHOTO_DISPLAY_SIZE}
            height={AUTHOR_PHOTO_DISPLAY_SIZE}
            loading="eager"
            decoding="async"
            className="h-28 w-28 rounded-full object-cover border border-border ring-2 ring-ring/30"
          />
        </picture>
        <div className="min-w-0 space-y-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">{AUTHOR_NAME}</h2>
            <p className="text-muted-foreground mt-1">
              Full-stack software engineer · Stockholm, Sweden
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href={AUTHOR_GITHUB} target="_blank" rel="noopener noreferrer">
                <Github className="mr-1.5 h-4 w-4" />
                GitHub
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={AUTHOR_LINKEDIN} target="_blank" rel="noopener noreferrer">
                <Linkedin className="mr-1.5 h-4 w-4" />
                LinkedIn
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={AUTHOR_DEVTO} target="_blank" rel="noopener noreferrer">
                <BookOpen className="mr-1.5 h-4 w-4" />
                dev.to
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={AUTHOR_MEDIUM} target="_blank" rel="noopener noreferrer">
                <Newspaper className="mr-1.5 h-4 w-4" />
                Medium
              </a>
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-4 max-w-3xl text-base leading-relaxed">
        <p>
          Mockifyer is built and maintained by {AUTHOR_NAME}. He builds mobile apps with React
          Native and Expo, and backends with Node.js and .NET. As a consultant he has also built
          identity and login integrations with OIDC and passkeys. Mockifyer is his open-source
          project for recording and replaying HTTP API mocks.
        </p>
        <div className="flex flex-wrap gap-2" aria-label="Focus areas">
          {FOCUS_AREAS.map((area) => (
            <Badge key={area} variant="secondary" className="font-normal">
              {area}
            </Badge>
          ))}
        </div>
        <p className="text-muted-foreground">
          Outside of work he loves coding, sports and tech, follows investing and startups, and
          is always curious to try new things.
        </p>
      </section>

      <section className="space-y-4 max-w-3xl">
        <h2 className="text-2xl font-semibold tracking-tight">About the project</h2>
        <p className="text-muted-foreground leading-relaxed">
          Mockifyer is primarily for React Native and Expo, and also works for web and Node.
        </p>
        <ul className="list-disc pl-5 space-y-2 text-muted-foreground leading-relaxed">
          {PROJECT_POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 max-w-3xl" aria-label="Explore Mockifyer">
        <a
          href={GITHUB_REPO}
          target="_blank"
          rel="noopener noreferrer"
          className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="h-full transition-colors hover:border-primary/40">
            <CardHeader className="p-4">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <Github className="h-4 w-4 text-primary shrink-0" />
                <span className="flex-1">GitHub repository</span>
                <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
              </CardTitle>
            </CardHeader>
          </Card>
        </a>
        <Link
          to="/packages"
          className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="h-full transition-colors hover:border-primary/40">
            <CardHeader className="p-4">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <Package className="h-4 w-4 text-primary shrink-0" />
                <span className="flex-1">npm packages</span>
              </CardTitle>
            </CardHeader>
          </Card>
        </Link>
        <Link
          to="/getting-started"
          className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="h-full transition-colors hover:border-primary/40">
            <CardHeader className="p-4">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <Rocket className="h-4 w-4 text-primary shrink-0" />
                <span className="flex-1">Getting Started</span>
              </CardTitle>
            </CardHeader>
          </Card>
        </Link>
        <Link
          to="/contact"
          className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Card className="h-full transition-colors hover:border-primary/40">
            <CardHeader className="p-4">
              <CardTitle className="text-base font-medium flex items-center gap-2">
                <Mail className="h-4 w-4 text-primary shrink-0" />
                <span className="flex-1">Contact</span>
              </CardTitle>
            </CardHeader>
          </Card>
        </Link>
      </section>
    </div>
  )
}
