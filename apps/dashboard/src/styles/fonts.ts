/*
 * Bundled fonts. Vite copies the .woff2 files into dist/assets and rewrites
 * the @font-face sources to relative URLs, so no font is fetched from another
 * origin. Cardo: Latin subset, weight 400 only. Inter: variable weight axis;
 * the browser downloads only the subsets whose unicode-range the page uses.
 */
import '@fontsource/cardo/latin-400.css';
import '@fontsource-variable/inter/wght.css';