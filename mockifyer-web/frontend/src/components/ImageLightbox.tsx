import { useState, useEffect } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ImageLightboxProps {
  src: string
  alt: string
  caption?: string
  className?: string
  thumbnailClassName?: string
  children?: React.ReactNode
}

export function ImageLightbox({
  src,
  alt,
  caption,
  className,
  thumbnailClassName,
  children,
}: ImageLightboxProps) {
  const [open, setOpen] = useState(false)
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false)

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    setPrefersReducedMotion(mediaQuery.matches)

    const handleChange = () => setPrefersReducedMotion(mediaQuery.matches)
    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <button
        onClick={() => setOpen(true)}
        className={cn('cursor-zoom-in hover:opacity-90 transition-opacity', thumbnailClassName)}
        aria-label={`Open enlarged view: ${alt}`}
      >
        {children || <img src={src} alt={alt} className={className} />}
      </button>

      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/90 backdrop-blur-sm',
            prefersReducedMotion
              ? 'data-[state=open]:opacity-100 data-[state=closed]:opacity-0'
              : 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0'
          )}
        />
        <DialogPrimitive.Content
          className="fixed left-[50%] top-[50%] z-50 translate-x-[-50%] translate-y-[-50%] p-4 focus:outline-none"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="lightbox-title"
            aria-describedby={caption ? 'lightbox-description' : undefined}
            className={cn(
              'relative max-w-[95vw] max-h-[95vh] flex flex-col bg-background rounded-lg shadow-2xl',
              prefersReducedMotion
                ? 'scale-100 opacity-100'
                : 'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95'
            )}
          >
            <DialogPrimitive.Close
              className="absolute -top-12 right-0 rounded-full p-2 text-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-black transition-colors z-10"
              aria-label="Close lightbox"
            >
              <X className="h-6 w-6" />
            </DialogPrimitive.Close>

            <DialogPrimitive.Title id="lightbox-title" className="sr-only">
              {alt}
            </DialogPrimitive.Title>

            <div className="flex items-center justify-center overflow-hidden rounded-t-lg">
              <img
                src={src}
                alt={alt}
                className="max-w-full max-h-[85vh] w-auto h-auto object-contain"
                loading="eager"
              />
            </div>

            {caption && (
              <DialogPrimitive.Description
                id="lightbox-description"
                className="p-4 text-sm text-muted-foreground bg-muted/50 rounded-b-lg border-t border-border"
              >
                {caption}
              </DialogPrimitive.Description>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
