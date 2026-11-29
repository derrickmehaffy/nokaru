import { defineConfig } from 'astro/config';

// Static output only. GitHub Pages serves dist/ at https://nokaru.app (custom domain, so no `base`).
export default defineConfig({
  site: 'https://nokaru.app',
  output: 'static',
  // Keep source whitespace: compression drops the space between text and a link on the next line.
  compressHTML: false,
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  // No dev toolbar, so nothing extra is injected while previewing locally.
  devToolbar: { enabled: false },
});
