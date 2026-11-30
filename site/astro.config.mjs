import { defineConfig } from 'astro/config';

// Static output only. GitHub Pages serves dist/ at https://nokaru.app (custom domain, so no `base`).
export default defineConfig({
  site: 'https://nokaru.app',
  output: 'static',
  // Keep source whitespace: compression drops the space between text and a link on the next line.
  compressHTML: false,
  trailingSlash: 'ignore',
  // Stylesheets always ship as files: the Content-Security-Policy (style-src 'self') blocks inline <style>.
  build: { format: 'directory', inlineStylesheets: 'never' },
  // No dev toolbar, so nothing extra is injected while previewing locally.
  devToolbar: { enabled: false },
});
