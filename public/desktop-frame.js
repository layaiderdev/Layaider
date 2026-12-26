// Loaded only by the single-use desktop embed document.
(() => {
  const owner = 'https://layaiderdev.github.io';
  const route = location.hash.slice(1);
  history.replaceState(null, '', '/');
  let applying = false;
  window.DesktopFrameTheme = theme => {
    if(!applying)parent.postMessage({type:'layaider-palette-change',theme},owner);
  };
  window.addEventListener('message', event => {
    if(event.source !== parent || event.origin !== owner || event.data?.type !== 'layaider-palette')return;
    applying = true;
    try { window.HarbourColours.apply(event.data.theme); } catch {} finally { applying = false; }
  });
  window.addEventListener('load', async () => {
    parent.postMessage({type:'layaider-ready'}, owner);
    if(['repos','git','sync','live'].includes(route)){
      await loadRepos();
      location.hash=route;
    }
  });
})();
