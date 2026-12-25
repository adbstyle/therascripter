// VERSUCHSCODE zu Issue #268
import { resolve } from 'path'
import { mergeConfig } from 'vite'
import base from './electron.vite.config'

export default mergeConfig(base as object, {
  main: {
    define: { __SPIKE_ROOT__: JSON.stringify(process.env.SPIKE_ROOT ?? '') },
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/spike268/entry.ts') },
        // Neben index.js, weil src/main/index.ts seine Pfade über __dirname bildet
        output: { chunkFileNames: '[name]-[hash].js' }
      }
    }
  }
})
