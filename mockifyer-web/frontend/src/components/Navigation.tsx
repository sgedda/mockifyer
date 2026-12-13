import { Link, useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Menu, Moon, Sun, Github, ChevronDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Logo from './Logo'
import { useTheme } from '@/lib/use-theme'
import { useBodyScrollLock } from '@/lib/use-body-scroll-lock'
import { GUIDE_ITEMS } from '@/lib/product-docs'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const navItems = [
  { href: '/getting-started', label: 'Get Started' },
  { href: '/features', label: 'Features' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/packages', label: 'Packages' },
  { href: '/faq', label: 'FAQ' },
]

export default function Navigation() {
  const location = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const { theme, toggleTheme } = useTheme()

  useBodyScrollLock(mobileMenuOpen)

  useEffect(() => {
    setMobileMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!mobileMenuOpen) {
      return
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileMenuOpen])

  const isActive = (path: string) => {
    return location.pathname === path || 
           (path === '/' && location.pathname === '/')
  }

  const isGuidesActive = () => {
    return location.pathname === '/guides' || location.pathname.startsWith('/guides/')
  }

  const isToolsActive = () => location.pathname.startsWith('/tools/')

  const closeMobileMenu = () => setMobileMenuOpen(false)

  return (
    <>
      {/* Preserve layout height when the bar is position:fixed while the menu is open */}
      {mobileMenuOpen ? <div className="h-16" aria-hidden="true" /> : null}
      <nav
        className={`${
          mobileMenuOpen ? 'fixed inset-x-0 top-0' : 'sticky top-0'
        } z-40 border-b border-border/80 bg-background/80 backdrop-blur`}
      >
      <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-4 px-5">
        <Link to="/" className="flex items-center gap-2 flex-shrink-0" aria-label="Mockifyer home">
          <Logo />
        </Link>
        
        {/* Desktop Navigation */}
        <nav className="ml-4 hidden items-center gap-1 lg:flex">
          {navItems.map((item) => (
            <Link
              key={item.href}
              to={item.href}
              className={`px-3 py-1.5 rounded-md text-[15px] font-medium transition-colors ${
                isActive(item.href)
                  ? 'text-foreground bg-muted'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
              }`}
            >
              {item.label}
            </Link>
          ))}
          
          {/* Guides Dropdown */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                className={`px-3 py-1.5 rounded-md text-[15px] font-medium transition-colors inline-flex items-center gap-1 ${
                  isGuidesActive()
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                Guides
                <ChevronDown className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem asChild>
                <Link to="/guides" className="cursor-pointer font-medium">
                  All Guides
                </Link>
              </DropdownMenuItem>
              {GUIDE_ITEMS.map((guide) => (
                <DropdownMenuItem key={guide.href} asChild>
                  <Link to={guide.href} className="cursor-pointer">
                    {guide.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Tools Dropdown */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                data-testid="nav-tools-trigger"
                className={`px-3 py-1.5 rounded-md text-[15px] font-medium transition-colors inline-flex items-center gap-1 ${
                  isToolsActive()
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                Tools
                <ChevronDown className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem asChild>
                <Link
                  to="/tools/mock-data-generator"
                  className="cursor-pointer"
                  data-testid="nav-mock-data-generator"
                >
                  Mock Data Generator
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>

        {/* Desktop Actions */}
        <div className="ml-auto hidden lg:flex items-center gap-2">
          <a
            href="https://github.com/sgedda/mockifyer"
            target="_blank"
            rel="noopener noreferrer"
            className="p-2 rounded-lg hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors"
            aria-label="GitHub"
          >
            <Github className="h-5 w-5" />
          </a>
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.preventDefault()
              toggleTheme()
            }}
            className="rounded-lg hover:bg-muted/60 text-muted-foreground hover:text-foreground"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? (
              <Sun className="h-5 w-5" />
            ) : (
              <Moon className="h-5 w-5" />
            )}
          </Button>
        </div>

        {/* Mobile Actions */}
        <div className="ml-auto lg:hidden flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.preventDefault()
              toggleTheme()
            }}
            className="text-muted-foreground"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? (
              <Sun className="h-5 w-5" />
            ) : (
              <Moon className="h-5 w-5" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="text-muted-foreground"
            aria-label="Menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-menu"
          >
            <Menu className="h-6 w-6" />
          </Button>
        </div>
      </div>

      {/* Mobile Navigation */}
      {mobileMenuOpen && (
        <>
          {createPortal(
            <div
              className="fixed inset-0 top-16 z-30 bg-background/70 lg:hidden"
              aria-hidden="true"
              data-testid="mobile-nav-backdrop"
              onClick={closeMobileMenu}
            />,
            document.body
          )}
          <nav
            id="mobile-nav-menu"
            data-testid="mobile-nav-menu"
            data-scroll-lock-scrollable
            className="relative z-40 lg:hidden max-h-[min(70dvh,calc(100dvh-4rem))] overflow-y-auto overscroll-contain border-t border-border bg-background px-5 py-3 space-y-1"
          >
            {navItems.map((item) => (
              <Link
                key={item.href}
                to={item.href}
                onClick={closeMobileMenu}
                className={`block px-3 py-2.5 rounded-lg text-[15px] font-medium ${
                  isActive(item.href)
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                {item.label}
              </Link>
            ))}
            
            {/* Guides submenu */}
            <div className="px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Guides
            </div>
            <Link
              to="/guides"
              onClick={closeMobileMenu}
              className={`block px-3 py-2 ml-2 rounded-lg text-sm font-medium ${
                isActive('/guides')
                  ? 'text-foreground bg-muted'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
              }`}
            >
              All Guides
            </Link>
            {GUIDE_ITEMS.map((guide) => (
              <Link
                key={guide.href}
                to={guide.href}
                onClick={closeMobileMenu}
                className={`block px-3 py-2 ml-2 rounded-lg text-sm font-medium ${
                  isActive(guide.href)
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                {guide.label}
              </Link>
            ))}

            <div className="px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Tools
            </div>
            <Link
              to="/tools/mock-data-generator"
              onClick={closeMobileMenu}
              data-testid="nav-mock-data-generator-mobile"
              className={`block px-3 py-2 ml-2 rounded-lg text-sm font-medium ${
                isActive('/tools/mock-data-generator')
                  ? 'text-foreground bg-muted'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
              }`}
            >
              Mock Data Generator
            </Link>
            
            <a
              href="https://github.com/sgedda/mockifyer"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-[15px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60"
            >
              <Github className="h-4 w-4" />
              GitHub
            </a>
          </nav>
        </>
      )}
    </nav>
    </>
  )
}
