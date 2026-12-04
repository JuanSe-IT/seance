import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fontLicensesPlugin } from './build/font-licenses';
import { checkMcpUrlSetting } from './build/mcp-url-setting';

checkMcpUrlSetting(process.env.VITE_MCP_URL);

export default defineConfig({
  base: './',
  plugins: [react(), fontLicensesPlugin()],
  build: {
    outDir: 'dist',
  },
});