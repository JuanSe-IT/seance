import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { loadDataTexts } from './data-source.js';
import { parseManifestText } from './model/parse-manifest.js';
import { parseReportText } from './model/parse-report.js';
import './styles/fonts.js';
import './styles/theme.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root not found');
}

const { manifestText, reportText } = loadDataTexts();

createRoot(rootElement).render(
  <StrictMode>
    <App
      manifest={parseManifestText(manifestText)}
      report={parseReportText(reportText)}
      mcpUrlSetting={import.meta.env.VITE_MCP_URL as string | undefined}
      origin={window.location.origin}
    />
  </StrictMode>,
);
