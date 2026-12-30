/// <reference types="vitest/config" />
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, './src') },
    },
    server: {
      // 開發時把 /api 轉到後端（VITE_API_MOCK=false 時才會用到）
      proxy: { '/api': { target: env.VITE_API_PROXY_TARGET || 'http://localhost:8000', changeOrigin: true } },
    },
    build: {
      rolldownOptions: {
        output: {
          // 第三方套件拆成獨立的檔案：主程式更新時瀏覽器仍可沿用快取；也讓首頁的主檔案維持在 500 kB 以下
          advancedChunks: {
            groups: [
              { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
              { name: 'ui', test: /node_modules[\\/](@radix-ui|radix-ui|cmdk|sonner|lucide-react|@floating-ui)[\\/]/ },
              { name: 'data', test: /node_modules[\\/](@tanstack|zod|react-hook-form|@hookform|zustand)[\\/]/ },
            ],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      env: { VITE_API_MOCK: 'true' },
    },
  }
})
