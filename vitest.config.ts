import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    exclude: ['node_modules/**', 'e2e/**', 'tests/**'],
    alias: {
      '~': fileURLToPath(new URL('./app/', import.meta.url)),
      '~~': fileURLToPath(new URL('./', import.meta.url))
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'], // 'text' prints in terminal, 'html' gives you a visual dashboard
      include: [
        'shared/utils/**/*.ts',
        'app/composables/**/*.ts',
        'app/helpers/**/*.ts',
        'utils/**/*.ts',
        'server/**/*.ts'
      ],
      exclude: [
        'shared/utils/types.ts',
        'shared/utils/market-data.ts',
        'shared/utils/tests/**',
        'app/helpers/tests/**',
        'utils/tests/**',
        'utils/seedData.ts',
        // Generated SOC → industry table (scripts/build-soc-industry-map.ts), tested through
        // socIndustryMap.ts
        'shared/utils/socIndustryMap.data.ts',
        // Generated employment table (same script), tested through socEmployment.ts
        'shared/utils/socEmployment.data.ts'
      ],
      thresholds: {
        perFile: true,
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80
      }
    }
  }
});
