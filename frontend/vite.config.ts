import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function apiOrigin(mode: string) {
  const fallback = 'http://127.0.0.1:8020'
  const origin = process.env.LENDEN_API_ORIGIN
  // Keep explicit test servers isolated from the local presentation database.
  if (origin && origin !== fallback && origin !== 'http://localhost:8020') return origin
  return loadEnv(mode, process.cwd(), 'LENDEN_LOCAL_').LENDEN_LOCAL_API_ORIGIN || origin || fallback
}

export default defineConfig(({ mode }) => ({
  optimizeDeps: { include: ['pdf-lib'] },
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiOrigin(mode),
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
}))
