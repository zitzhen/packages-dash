import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://dash.zitzhen.cn',
  srcDir: './src/site',
  publicDir: './src/site/public',
  output: 'static',
  outDir: './dist',
  build: {
    format: 'directory',
  },
  devToolbar: {
    enabled: false,
  },
});
