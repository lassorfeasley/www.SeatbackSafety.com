import { defineConfig } from 'vite'
import { localScanner } from './ops/scanner/localScanner'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), localScanner()],
  build: {
    rollupOptions: {
      output: {
        // Tesseract requests the language by name from its configured directory.
        assetFileNames: asset => asset.name === 'eng.traineddata.gz'
          ? 'assets/ocr/[name][extname]' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})

