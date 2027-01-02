import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkNest } from '../scripts/setup.mjs';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.',import.meta.url));
const nest = linkNest(resolve(root,'..'),process.env.NEST_ROOT,{requireExisting:true});
const stock = resolve(nest,'apps/user-ui');

export default defineConfig({
  root,
  base:'/demo/software-factory/',
  esbuild:{jsx:'automatic'},
  publicDir:false,
  envDir:false,
  define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('/api')},
  resolve:{
    alias:{
      '@nest-assets':resolve(stock,'public'),
      '@nest-files':resolve(stock,'src/PublishedArtifacts.tsx'),
    },
    dedupe:['react','react-dom'],
  },
  build:{
    outDir:resolve(root,'../dist/demos/software-factory'),
    emptyOutDir:true,
  },
});
