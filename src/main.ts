import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800-italic.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import './ui/styles.css';

const root = document.getElementById('app')!;
const fail = (err: any) => {
  console.error(err);
  root.innerHTML = `<pre style="color:#f88;padding:24px;white-space:pre-wrap">${String(err?.stack ?? err)}</pre>`;
};

// One page, several modes, each loaded on demand: ?mode=armory, ?mode=island (free roam), ?mode=lab.
const mode = new URLSearchParams(location.search).get('mode') ?? 'lab';
if (mode === 'armory') import('./showroom/armory').then((m) => m.startArmory(root)).catch(fail);
else import('./game/lab').then((m) => m.startLab(root, { map: mode === 'island' ? 'island' : 'lab' })).catch(fail);
