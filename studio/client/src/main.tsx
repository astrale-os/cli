import BRAND_ICON from '@astrale-os/ui/brand/icons/symbol-gradient/favicon.svg'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'

import { App } from './app'
import { HostTitlebar } from './components/host-chrome'
import { api, qk, refusalOf } from './lib/api'
import { queryClient } from './lib/query'
import { installSession, markFirstScreen } from './lib/session'
import { useUI } from './lib/store'
import { CANVAS_SIZES } from './studio/canvas/metrics'
import { NoProjectHome } from './studio/project/home'
import './styles.css'

// The tab shows the Astrale symbol in its gradient, the UI library's favicon of the Astrale apps
// (index.html leaves it empty until now).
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

/**
 * The Studio is launched with a Project open, or with none: then it offers to open one, and the
 * page starts again once one is. Which, the launch says (`/api/launch`); read once per page. Its
 * first screen drawn, the page says so to the app that loaded it (lib/session.ts): the Project's
 * once `App` is past "Connecting to studio…", else the Projects home with no Project open, or the
 * refusal.
 */
function ProjectGate({ children }: { children: ReactNode }) {
  const launch = useQuery({ queryKey: qk.launch, queryFn: api.launch, staleTime: Infinity })
  // the refusal: the launch was not answered to this page (no session, or not this launch's)
  const final = launch.isError ? 'refused' : launch.data?.project === null ? 'home' : undefined
  useEffect(() => {
    if (final) markFirstScreen(final)
  }, [final])
  if (launch.isPending)
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground">
        Connecting to studio…
      </div>
    )
  if (launch.isError)
    return (
      <div className="relative h-full flex items-center justify-center text-muted-foreground">
        <HostTitlebar />
        {refusalOf(launch.error)}
      </div>
    )
  if (launch.data.project === null) return <NoProjectHome />
  return children
}

// Before anything is fetched: every request to this Studio's API carries the page's session.
installSession()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ProjectGate>
        <App />
      </ProjectGate>
      <ThemedToaster />
    </QueryClientProvider>
  </StrictMode>,
)
