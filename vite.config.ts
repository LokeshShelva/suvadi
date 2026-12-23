import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'suvadi-mark.svg',
        'suvadi-apple-touch-icon.png',
        'suvadi-app-icon-192.png',
        'suvadi-app-icon-512.png',
        'suvadi-maskable-512.png',
      ],
      manifest: {
        name: 'Suvadi',
        short_name: 'Suvadi',
        description: 'Private, phone-first memory app for notes, photos, and voice memos.',
        start_url: '/',
        display: 'standalone',
        background_color: '#f7fafa',
        theme_color: '#f7fafa',
        icons: [
          {
            src: '/suvadi-app-icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/suvadi-app-icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/suvadi-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/generativelanguage\.googleapis\.com\//,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
  },
});
