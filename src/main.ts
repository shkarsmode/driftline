import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800-italic.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import './ui/styles.css';
import { startLab } from './game/lab';

const root = document.getElementById('app')!;
startLab(root).catch((err) => {
  console.error(err);
  root.innerHTML = `<pre style="color:#f88;padding:24px;white-space:pre-wrap">${String(err?.stack ?? err)}</pre>`;
});
