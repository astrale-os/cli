import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// The Domain Studio SPA. Built into client/dist and served by the Bun server.
// In dev, `vite` runs HMR and the Bun server proxies non-/api requests to it
// (see DOMAIN_STUDIO_DEV in server/launch/studio.ts).
//
// The studio server ALWAYS fronts Vite on a different port, whether that port was
// picked by `astrale studio --dev` (which passes it as STUDIO_VITE_PORT) or left at
// the default below — so the two rules under `server` apply to both cases.
const vitePort = process.env.STUDIO_VITE_PORT ? Number(process.env.STUDIO_VITE_PORT) : 5173

// `astrale studio --dev` hands each Vite it starts a value of its own, and waits until the port
// answers it back: another Studio's Vite may answer on the same port (VITE_LAUNCH_ENV and
// VITE_LAUNCH_PATH in src/commands/studio.ts).
const launch = process.env.STUDIO_VITE_LAUNCH
const launchProof: Plugin = {
  name: 'studio-launch-proof',
  configureServer(server) {
    server.middlewares.use('/__studio-launch', (_request, response) => {
      response.setHeader('content-type', 'text/plain')
      response.end(launch)
    })
  },
}

export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss(), ...(launch ? [launchProof] : [])],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./client/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  server: {
    // bind IPv4 explicitly: Node resolves `localhost` verbatim, so Vite could end up
    // on [::1] only while the studio's dev proxy dials 127.0.0.1 — the page then hangs
    host: '127.0.0.1',
    port: vitePort,
    // Never drift to a free port: the proxy dials VITE_URL and the HMR socket dials
    // the port below, so a Vite that moved is a Vite nobody can reach. Fail loudly.
    strictPort: true,
    // The page is served by the proxy on ANOTHER port, and that proxy speaks HTTP
    // only — a socket aimed at the page origin never connects, and the Vite client
    // then reloads the page in a loop. Dial Vite itself.
    hmr: { host: '127.0.0.1', clientPort: vitePort },
  },
  // `@astrale-os/shell` resolves to a workspace SOURCE symlink in the monorepo
  // (not the published bundle it was as a standalone package). Pre-bundle it so
  // dev doesn't try to serve its entire shell→kernel source graph as thousands of
  // unbundled on-demand modules (which wedges the browser).
  optimizeDeps: { include: ['@astrale-os/shell'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // The startup chunk is ~721 kB uncompressed after the Schema UI and its
    // 1.6 MB ELK worker are deferred. Keep a tight budget around that measured
    // baseline so real growth still warns without flagging the intentional app shell.
    chunkSizeWarningLimit: 750,
  },
})
