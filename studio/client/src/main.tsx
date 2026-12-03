import BRAND_ICON from '@astrale-os/ui/brand/icons/tile-blue/favicon-32.png'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'

import { App } from './app'
import { queryClient } from './lib/query'
import { useUI } from './lib/store'
import { CANVAS_SIZES } from './studio/canvas/metrics'
import './styles.css'

// The tab shows the Astrale icon, the UI library's own (index.html leaves it empty until now).
document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', BRAND_ICON)

// The sizes a card is measured at, on the root: the canvas and the pages that show a card's
// badge outside it draw at the same ones.
for (const [name, value] of Object.entries(CANVAS_SIZES)) {
  document.documentElement.style.setProperty(name, value)
}

function ThemedToaster() {
  const theme = useUI((state) => state.resolvedTheme)
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <ThemedToaster />
    </QueryClientProvider>
  </StrictMode>,
)
