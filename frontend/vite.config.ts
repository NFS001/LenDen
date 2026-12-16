import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createRequire} from 'node:module'
import type {Plugin} from 'vite'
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

// Keep OCR on this origin. The worker loads language files by their fixed names.
function licenceLanguages():Plugin {
  const require=createRequire(import.meta.url)
  const files=new Map(['ben','eng'].map(code=>{
    const name=code+'.traineddata'
    const path=require.resolve('@tesseract.js-data/'+code+'/4.0.0_best_int/'+name+'.gz')
    return ['ocr/'+name,gunzipSync(readFileSync(path))] as const
  }))
  return {
    name:'licence-languages',
    configureServer(server){
      server.middlewares.use((req,res,next)=>{
        const data=files.get(req.url?.slice(1)||'')
        if(!data)return next()
        res.setHeader('Content-Type','application/octet-stream')
        res.end(data)
      })
    },
    generateBundle(){
      for(const [fileName,source] of files)this.emitFile({type:'asset',fileName,source})
    }
  }
}

export default defineConfig(({ mode }) => ({
  optimizeDeps: { include: ['pdf-lib'] },
  plugins: [react(), tailwindcss(), licenceLanguages()],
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
