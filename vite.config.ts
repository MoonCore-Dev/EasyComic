import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  server: {
    port: 5173,
    // 开发模式预热：启动时提前转换首屏主链路模块，减少 Electron 首次加载时按需编译的等待
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/components/Library.tsx',
        './src/components/ComicGrid.tsx',
        './src/components/CoverResolver.tsx',
        './src/components/Sidebar.tsx',
        './src/components/TitleBar.tsx',
        './src/components/CustomScrollbar.tsx',
        './src/components/BackdropLayer.tsx',
        './src/components/ComicReader.tsx',
        './src/components/SettingsModal.tsx',
        './src/comic/useComicLibrary.ts',
        './src/comic/usePersisted.ts',
        './src/comic/useReaderSettings.ts',
        './src/comic/useHomeSettings.ts',
        './src/comic/useResponsiveGrid.ts',
        './src/store/toast.tsx'
      ]
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
})
