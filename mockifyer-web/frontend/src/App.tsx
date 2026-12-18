import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import Navigation from './components/Navigation'
import Footer from './components/Footer'
import { Navigate } from 'react-router-dom'
import { useEffect, lazy, Suspense } from 'react'
import { useLocation } from 'react-router-dom'
import { ThemeProvider } from './lib/use-theme'
import PageSeoManager from './components/PageSeoManager'

// Eager load homepage and key pages (for tests and SEO)
import Introduction from './pages/Introduction'
import GettingStarted from './pages/GettingStarted'
import E2ETutorial from './pages/E2ETutorial'

// Lazy load remaining pages for code splitting
const DateConfig = lazy(() => import('./pages/DateConfig'))
const ConfigReference = lazy(() => import('./pages/ConfigReference'))
const Contact = lazy(() => import('./pages/Contact'))
const About = lazy(() => import('./pages/About'))
const Comparisons = lazy(() => import('./pages/Comparisons'))
const Features = lazy(() => import('./pages/Features'))
const FAQ = lazy(() => import('./pages/FAQ'))
const Packages = lazy(() => import('./pages/Packages'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Guides = lazy(() => import('./pages/Guides'))
const MockAtTheNetworkEdge = lazy(() => import('./pages/guides/MockAtTheNetworkEdge'))
const ReproduceTesterBugs = lazy(() => import('./pages/guides/ReproduceTesterBugs'))
const StableReactNativeE2E = lazy(() => import('./pages/guides/StableReactNativeE2E'))
const MockDrift = lazy(() => import('./pages/guides/MockDrift'))
const ReactNativeWithoutMSW = lazy(() => import('./pages/guides/ReactNativeWithoutMSW'))
const HowToMockApiCallsInReactNative = lazy(() => import('./pages/guides/HowToMockApiCallsInReactNative'))
const BrowserRecordReplay = lazy(() => import('./pages/guides/BrowserRecordReplay'))
const MockifyerAtlas = lazy(() => import('./pages/guides/MockifyerAtlas'))
const AtlasFromPlaywright = lazy(() => import('./pages/guides/AtlasFromPlaywright'))
const HowAtlasWorks = lazy(() => import('./pages/guides/HowAtlasWorks'))
const Streaming = lazy(() => import('./pages/guides/Streaming'))
const ResfeberE2E = lazy(() => import('./pages/guides/ResfeberE2E'))
const MockifyerVsPlaywright = lazy(() => import('./pages/guides/MockifyerVsPlaywright'))
const MockDataGenerator = lazy(() => import('./pages/MockDataGenerator'))
const NotFound = lazy(() => import('./pages/NotFound'))

function HashScrollHandler() {
  const location = useLocation()

  useEffect(() => {
    if (location.hash) {
      const id = location.hash.substring(1)
      // Playground share state lives in the hash (`#mdg1.…`) — not an element id
      if (id.startsWith('mdg1.')) {
        return
      }

      const scrollToHash = () => {
        const element = document.getElementById(id)
        if (element) {
          const headerOffset = 64
          const elementPosition = element.getBoundingClientRect().top
          const offsetPosition = elementPosition + window.pageYOffset - headerOffset
          
          window.scrollTo({
            top: offsetPosition,
            behavior: 'smooth'
          })
          return true
        }
        return false
      }

      // Try immediately
      if (!scrollToHash()) {
        // Retry after lazy components load
        const timeoutId = setTimeout(scrollToHash, 100)
        return () => clearTimeout(timeoutId)
      }
    }
  }, [location])

  return null
}

function LoadingFallback() {
  return (
    <div className="flex items-center justify-center min-h-[50vh]">
      <div className="text-muted-foreground">Loading...</div>
    </div>
  )
}

function App() {
  return (
    <ThemeProvider>
      {/* Ensure .dark class is included in build - used dynamically */}
      <div className="hidden dark:block" />
      <BrowserRouter
        basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <div className="min-h-screen bg-background">
          <PageSeoManager />
          <HashScrollHandler />
          <Navigation />
          <main>
            <Suspense fallback={<LoadingFallback />}>
              <Routes>
              <Route path="/" element={<Introduction />} />
              <Route path="/index.html" element={<Introduction />} />
              <Route path="/features" element={<Features />} />
              <Route path="/faq" element={<FAQ />} />
              <Route path="/packages" element={<Packages />} />
              <Route path="/dashboard" element={<Dashboard />} />
              
              {/* Guides */}
              <Route path="/guides" element={<Guides />} />
              <Route path="/guides/mock-at-the-network-edge" element={<MockAtTheNetworkEdge />} />
              <Route path="/guides/reproduce-tester-bugs" element={<ReproduceTesterBugs />} />
              <Route path="/guides/stable-react-native-e2e" element={<StableReactNativeE2E />} />
              <Route path="/guides/mock-drift" element={<MockDrift />} />
              <Route path="/guides/react-native-without-msw" element={<ReactNativeWithoutMSW />} />
              <Route path="/guides/how-to-mock-api-calls-in-react-native" element={<HowToMockApiCallsInReactNative />} />
              <Route path="/guides/browser-record-replay" element={<BrowserRecordReplay />} />
              <Route path="/guides/mockifyer-atlas" element={<MockifyerAtlas />} />
              <Route path="/guides/atlas-from-playwright" element={<AtlasFromPlaywright />} />
              <Route path="/guides/how-atlas-works" element={<HowAtlasWorks />} />
              <Route path="/guides/streaming" element={<Streaming />} />
              <Route path="/guides/resfeber-e2e" element={<ResfeberE2E />} />
              <Route path="/guides/mockifyer-vs-playwright" element={<MockifyerVsPlaywright />} />
              
              {/* Redirects for removed pages */}
              <Route path="/playground" element={<Navigate to="/getting-started" replace />} />
              <Route path="/timeline" element={<Navigate to="/dashboard#network" replace />} />
              <Route path="/settings" element={<Navigate to="/date-config" replace />} />
              <Route path="/browser-guide" element={<Navigate to="/guides/browser-record-replay" replace />} />
              
              <Route path="/date-config" element={<DateConfig />} />
              <Route path="/getting-started" element={<GettingStarted />} />
              <Route path="/config-reference" element={<ConfigReference />} />
              <Route path="/comparisons" element={<Comparisons />} />
              <Route path="/e2e-tutorial" element={<E2ETutorial />} />
              <Route path="/contact" element={<Contact />} />
              <Route path="/about" element={<About />} />
              <Route path="/tools/mock-data-generator" element={<MockDataGenerator />} />
              
              {/* 404 catch-all */}
              <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </main>
          <Footer />
          <Toaster />
        </div>
      </BrowserRouter>
    </ThemeProvider>
  )
}

export default App

