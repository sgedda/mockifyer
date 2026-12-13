import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { ArrowLeft, ExternalLink, Github } from 'lucide-react'
import {
  AUTHOR_DEVTO,
  AUTHOR_GITHUB,
  AUTHOR_LINKEDIN,
  AUTHOR_NAME,
  AUTHOR_PHOTO_DISPLAY_SIZE,
  AUTHOR_PHOTO_PATH,
  AUTHOR_PHOTO_WEBP_PATH,
} from '@/lib/seo'

const GITHUB_REPO = 'https://github.com/sgedda/mockifyer'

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
        <div className="space-y-4 text-base leading-relaxed min-w-0">
          <p>
            Mockifyer is built and maintained by {AUTHOR_NAME}, a full-stack software engineer
            based in Stockholm, Sweden. He builds mobile apps with React Native and Expo, and
            backends with Node.js and .NET. As a consultant he has also built identity and login
            integrations with OIDC and passkeys. Mockifyer is his open-source project for
            recording and replaying HTTP API mocks. It is primarily for React Native and Expo,
            and also works for web and Node apps.
          </p>
          <p>
            Outside of work he loves coding, sports and tech, follows investing and startups, and
            is always curious to try new things.
          </p>
        </div>
      </section>

      <section className="space-y-4 max-w-3xl">
        <h2 className="text-2xl font-semibold tracking-tight">About the project</h2>
        <p className="text-muted-foreground leading-relaxed">
          Mockifyer is primarily for React Native and Expo, and also works for web and Node.
          It intercepts fetch and axios in the JavaScript runtime, so it runs on simulators and
          real devices without a service worker or native proxy setup. The local dashboard can
          switch scenarios on a running device or simulator, and date control helps keep Maestro
          E2E runs stable. Explore the source on GitHub, browse the npm packages, follow Getting
          Started, or reach out via Contact.
        </p>
        <ul className="space-y-2 text-muted-foreground">
          <li>
            <a
              href={GITHUB_REPO}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline inline-flex items-center gap-1"
            >
              GitHub repository
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </li>
          <li>
            <Link to="/packages" className="text-primary hover:underline">
              npm packages
            </Link>
          </li>
          <li>
            <Link to="/getting-started" className="text-primary hover:underline">
              Getting Started
            </Link>
          </li>
          <li>
            <Link to="/contact" className="text-primary hover:underline">
              Contact
            </Link>
          </li>
        </ul>
      </section>

      <section className="space-y-4 max-w-3xl border-t border-border pt-12">
        <h2 className="text-2xl font-semibold tracking-tight">Find Sebastian online</h2>
        <ul className="space-y-2 text-muted-foreground">
          <li>
            <a
              href={AUTHOR_GITHUB}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline inline-flex items-center gap-1.5"
            >
              <Github className="h-4 w-4" />
              GitHub
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </li>
          <li>
            <a
              href={AUTHOR_DEVTO}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline inline-flex items-center gap-1"
            >
              dev.to
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </li>
          <li>
            <a
              href={AUTHOR_LINKEDIN}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline inline-flex items-center gap-1"
            >
              LinkedIn
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </li>
        </ul>
      </section>
    </div>
  )
}
