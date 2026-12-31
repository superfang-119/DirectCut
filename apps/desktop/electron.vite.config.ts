// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    server: {
      host: '127.0.0.1',
      port: 5173
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()],
    build: {
      minify: 'esbuild',
      target: 'es2022',
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/')
            if (
              norm.includes('node_modules/react/') ||
              norm.includes('node_modules/react-dom/') ||
              norm.includes('node_modules/scheduler/')
            ) {
              return 'vendor-react'
            }
            if (norm.includes('node_modules/@xyflow/')) return 'vendor-xyflow'
            if (norm.includes('node_modules/lexical/') || norm.includes('node_modules/@lexical/')) return 'vendor-lexical'
            if (norm.endsWith('/i18nExtra.ts')) {
              return 'i18n-extra'
            }
            if (norm.endsWith('/i18nStudio.ts')) {
              return 'i18n-studio'
            }
            if (
              norm.endsWith('/i18n.ts') ||
              norm.endsWith('/i18nWaveB.ts') ||
              norm.endsWith('/src/shared/brand.ts')
            ) {
              return 'i18n-core'
            }
            if (norm.endsWith('/src/shared/mcpGeneratedCatalog.ts')) return 'mcp-catalog'
            if (norm.endsWith('/renderer/src/types/project.ts')) return 'project-model'
            if (
              norm.includes('/src/renderer/src/types/') ||
              norm.includes('/src/renderer/src/utils/') ||
              norm.endsWith('/components/Icons.tsx') ||
              norm.endsWith('/components/TopTitleBar.tsx') ||
              norm.endsWith('/shell/stages.ts') ||
              norm.includes('vite/preload-helper')
            ) {
              return 'core-runtime'
            }
            if (
              norm.endsWith('/studio/studioTypes.ts') ||
              norm.endsWith('/studio/directorPresets.ts') ||
              norm.endsWith('/studio/dragConstants.ts')
            ) {
              return 'studio-shared'
            }
            if (
              norm.endsWith('/studio/components/Director3DStageView.tsx') ||
              norm.endsWith('/studio/components/stage3dEngine.ts')
            ) {
              return 'stage-compose-3d'
            }
            if (norm.endsWith('/studio/components/CanvasStudioView.tsx')) {
              return 'stage-compose-canvas'
            }
            if (norm.endsWith('/stages/StartStage.tsx')) {
              return 'stage-start'
            }
            if (
              norm.endsWith('/stages/AssetsStage.tsx') ||
              norm.endsWith('/studio/components/AssetsHubView.tsx')
            ) {
              return 'stage-assets'
            }
            if (norm.endsWith('/stages/DeliverStage.tsx')) {
              return 'stage-deliver'
            }
            if (
              norm.endsWith('/stages/ProduceStage.tsx') ||
              norm.endsWith('/studio/components/MonitorStage.tsx') ||
              norm.endsWith('/studio/components/MediaViewer.tsx') ||
              norm.endsWith('/studio/components/StudioPrecisionPlayer.tsx') ||
              norm.endsWith('/studio/components/ShotInspector.tsx') ||
              norm.endsWith('/studio/components/StoryboardDock.tsx') ||
              norm.endsWith('/studio/components/AssetSidebar.tsx') ||
              norm.includes('/studio/components/inspector/')
            ) {
              return 'stage-produce'
            }
            if (
              norm.endsWith('/stages/EditStage.tsx') ||
              norm.endsWith('/components/TimelineCanvas.tsx') ||
              norm.endsWith('/components/InspectorPane.tsx') ||
              norm.endsWith('/components/ResourceDockPane.tsx') ||
              norm.endsWith('/components/PreviewStagePane.tsx') ||
              norm.endsWith('/components/TimelineToolbarAndHeaders.tsx') ||
              norm.endsWith('/components/TimelineScrollBars.tsx') ||
              norm.endsWith('/components/MediaLibraryPane.tsx') ||
              norm.endsWith('/components/ViewerOverlay.tsx') ||
              norm.endsWith('/components/VideoScopesPanel.tsx') ||
              norm.endsWith('/components/VoiceoverBar.tsx') ||
              norm.endsWith('/components/ColorWheel.tsx') ||
              norm.endsWith('/components/InspectorPrimitives.tsx')
            ) {
              return 'stage-edit'
            }
            return undefined
          }
        }
      }
    }
  }
})
