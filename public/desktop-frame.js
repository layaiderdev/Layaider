// Loaded only by the single-use desktop embed document.
(() => {
  const owner = 'https://layaiderdev.github.io';
  const route = location.hash.slice(1);
  window.pairedRoute=route;
  history.replaceState(null, '', '/');
  let applying = false;
  window.addEventListener('message',event=>{
    if(event.source!==parent||event.origin!==owner||event.data?.type!=='layaider-chrome-state')return;
    if(document.documentElement.hasAttribute('data-desk')){
      window.pairedUpdate=!!event.data.flag;
      document.dispatchEvent(new Event('windows-version'));return;
    }
    let link=document.getElementById('chromeUpdateEntry');
    if(!link){
      link=document.createElement('button');link.id='chromeUpdateEntry';link.className='nav-item';
      link.onclick=()=>parent.postMessage({type:'layaider-show-chrome-updates'},owner);
      document.querySelector('.hla-nav').prepend(link);
    }
    link.textContent='Chrome updates';
    if(event.data.flag){const b=document.createElement('b');b.className='attention-count';b.textContent='1';link.append(b)}
  });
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
    if(!document.documentElement.hasAttribute('data-desk')&&['repos','git','sync','live'].includes(route)){
      await loadRepos();
      location.hash=route;
    }
  });
})();
