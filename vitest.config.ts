import fs from 'node:fs';
import path from 'node:path';
import { mergeConfig, defineConfig } from 'vitest/config';
import viteConfig from './vite.config';

const ROOT_DIR = path.resolve(__dirname);
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'e2e', '.claude', '.git', 'artifacts']);
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const JSDOM_DIRECTIVE_RE = /@(?:vitest|jest)-environment\s+jsdom\b/;
const REQUIRES_ISOLATION_RE =
  /\bvi\.(?:mock|doMock|resetModules|hoisted|stubGlobal|unstubAllGlobals|stubEnv|spyOn|useFakeTimers)\b|process\.env\.[A-Z0-9_]+\s*=|delete\s+process\.env|(?:globalThis|global|window)\.fetch\s*=|Object\.defineProperty\(\s*(?:window|globalThis|navigator|document)\b/;

function partitionTestSuites(rootDir: string): {
  nodeShared: string[];
  jsdomShared: string[];
} {
  const nodeShared: string[] = [];
  const jsdomShared: string[] = [];

  const walk = (dir: string, relPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) {
        if (rel.startsWith('server/')) continue;
        let src = '';
        try {
          src = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        if (REQUIRES_ISOLATION_RE.test(src)) continue;
        if (JSDOM_DIRECTIVE_RE.test(src)) {
          jsdomShared.push(rel);
        } else {
          nodeShared.push(rel);
        }
      }
    }
  };

  walk(rootDir, '');
  return { nodeShared, jsdomShared };
}

const { nodeShared, jsdomShared } = partitionTestSuites(ROOT_DIR);
const baseExcludes = ['**/node_modules/**', '**/dist/**', 'e2e/**', '.claude/worktrees/**'];

export default mergeConfig(
  viteConfig({ command: 'serve', mode: 'test' } as any),
  defineConfig({
    test: {
      pool: 'threads',
      css: false,
      // Heavy React/TipTap tests exceed 5s on 2-vCPU CI runners under load.
      testTimeout: 15_000,
      deps: {
        optimizer: {
          client: {
            enabled: true,
            include: [
              'react',
              'react-dom',
              'react-dom/client',
              'react-router-dom',
              '@testing-library/react',
              'lucide-react',
              '@tiptap/core',
              '@tiptap/react',
              '@tiptap/starter-kit',
            ],
            exclude: ['docx'],
          },
        },
      },
      // jsdom throws SecurityError on localStorage/sessionStorage access for
      // "opaque origins" unless constructed with a real http(s) URL.
      environmentOptions: {
        jsdom: {
          url: 'http://localhost:3000/',
        },
      },
      // See src/testSetup.ts — registers @testing-library/react's cleanup()
      // in afterEach, which doesn't happen automatically since test.globals
      // is off here.
      setupFiles: ['./src/testSetup.ts'],
      // Playwright end-to-end specs run with `npm run test:e2e`, not vitest.
      exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**', '.claude/worktrees/**'],
      projects: [
        ...(nodeShared.length > 0
          ? [
              {
                extends: true as const,
                test: {
                  name: 'unit-node',
                  environment: 'node',
                  isolate: false,
                  include: nodeShared,
                },
              },
            ]
          : []),
        ...(jsdomShared.length > 0
          ? [
              {
                extends: true as const,
                test: {
                  name: 'unit-jsdom',
                  environment: 'jsdom',
                  isolate: false,
                  include: jsdomShared,
                },
              },
            ]
          : []),
        {
          extends: true as const,
          test: {
            name: 'isolated',
            isolate: true,
            exclude: [...baseExcludes, ...nodeShared, ...jsdomShared],
          },
        },
      ],
    },
  })
);
