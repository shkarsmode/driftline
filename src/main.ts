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

// One page, several modes, each loaded on demand: no mode or ?mode=menu (main menu and legend
// picker), ?mode=legends (legend gallery), ?mode=br (duos match, &legend=<id>), ?mode=armory,
// ?mode=island (free roam), ?mode=lab, ?mode=hud (HUD demo), ?mode=showcase (development gallery).
const mode = new URLSearchParams(location.search).get('mode') ?? 'menu';
if (mode === 'armory') import('./showroom/armory').then((m) => m.startArmory(root)).catch(fail);
else if (mode === 'br') import('./game/brGame').then((m) => m.startBr(root)).catch(fail);
else if (mode === 'hud') import('./ui/br/hudDemo').then((m) => m.startHudDemo(root)).catch(fail);
else if (mode === 'legends') import('./front/legends').then((m) => m.startLegends(root)).catch(fail);
else if (mode === 'showcase') import('./showroom/showcase').then((m) => m.startShowcase(root)).catch(fail);
else if (mode === 'lab' || mode === 'island')
  import('./game/lab').then((m) => m.startLab(root, { map: mode === 'island' ? 'island' : 'lab' })).catch(fail);
else import('./front/menu').then((m) => m.startMenu(root)).catch(fail);
