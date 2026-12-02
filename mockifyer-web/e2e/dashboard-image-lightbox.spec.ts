import { test, expect } from '@playwright/test'

test.describe('Dashboard Image Lightbox', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')
  })

  test('should navigate to MCP demo section', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    await page.waitForLoadState('networkidle')
    
    const mcpDemoSection = page.locator('#mcp-demo')
    await expect(mcpDemoSection).toBeVisible()
  })

  test('should display MCP demo images with zoom cursor', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const count = await thumbnails.count()
    
    expect(count).toBeGreaterThan(0)
    
    const firstThumbnail = thumbnails.first()
    await expect(firstThumbnail).toBeVisible()
    
    const parentButton = firstThumbnail.locator('..')
    const cursorStyle = await parentButton.evaluate((el) => 
      window.getComputedStyle(el).cursor
    )
    expect(cursorStyle).toContain('zoom')
  })

  test('should open lightbox when clicking an image', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    const enlargedImage = dialog.locator('img')
    await expect(enlargedImage).toBeVisible()
  })

  test('should display caption in lightbox', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    const caption = dialog.locator('#lightbox-description')
    await expect(caption).toBeVisible()
    const captionText = await caption.textContent()
    expect(captionText).toBeTruthy()
    expect(captionText!.length).toBeGreaterThan(0)
  })

  test('should close lightbox on Escape key', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    
    await expect(dialog).not.toBeVisible({ timeout: 5000 })
  })

  test('should close lightbox when clicking close button', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    const closeButton = page.locator('[aria-label="Close lightbox"]')
    await expect(closeButton).toBeVisible()
    await closeButton.click()
    
    await expect(dialog).not.toBeVisible()
  })

  test('should close lightbox when clicking backdrop', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    await page.locator('body').click({ position: { x: 10, y: 10 } })
    await expect(dialog).not.toBeVisible()
  })

  test('should have accessible attributes', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    
    const title = dialog.locator('#lightbox-title')
    await expect(title).toBeAttached()
    
    const description = dialog.locator('#lightbox-description')
    await expect(description).toBeVisible()
  })

  test('should lock body scroll when lightbox is open', async ({ page }) => {
    await page.goto('/dashboard#mcp-demo')
    
    const bodyOverflowBefore = await page.evaluate(() => document.body.style.overflow)
    expect(bodyOverflowBefore).toBe('')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    await page.waitForTimeout(300)
    
    const bodyOverflowOpen = await page.evaluate(() => document.body.style.overflow)
    expect(bodyOverflowOpen).toBe('hidden')
    
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await expect(dialog).not.toBeVisible({ timeout: 5000 })
    
    await page.waitForTimeout(300)
    const bodyOverflowAfter = await page.evaluate(() => document.body.style.overflow)
    expect(bodyOverflowAfter).toBe('')
  })

  test('should work on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/dashboard#mcp-demo')
    
    const thumbnails = page.locator('figure img[src*="mcp-demo"]')
    const firstThumbnail = thumbnails.first()
    await firstThumbnail.click()
    
    const dialog = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(dialog).toBeVisible()
    
    const enlargedImage = dialog.locator('img')
    await expect(enlargedImage).toBeVisible()
    
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
  })
})
