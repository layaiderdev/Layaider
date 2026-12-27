/* Shared device setup. Never import commands, untrusted URLs or credentials. */
window.SetupGuide=(()=>{
  'use strict';
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const store='layaider.guide.1';
  const links={termux:'https://github.com/termux/termux-app#installation',debian:'https://github.com/termux/proot-distro',
    aider:'https://aider.chat/docs/install.html',boot:'https://github.com/termux/termux-boot',releases:'https://github.com/layaiderdev/Layaider/releases/latest'};
  const tabs={guide:'Setup',config:'Configuration',startup:'Startup',health:'Health & backups',github:'GitHub'};
  const button=(op,title,arg='',primary=false)=>'<button type="button" data-job="'+esc(op)+'" data-key="'+esc(arg)+'" class="'+(primary?'important':'')+'">'+esc(title)+'</button>';
  const link=(to,title)=>button('link',title,to);
  const block=(title,body)=>'<section><h3>'+esc(title)+'</h3>'+body+'</section>';
  const facts=rows=>'<dl class="facts">'+rows.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl>';
  const field=(name,label,value)=>'<label>'+esc(label)+'<input autocomplete="off" id="sg-'+name+'" value="'+esc(value)+'"></label>';
  const code=(title,info,text)=>block(title,'<p>'+esc(info)+'</p><textarea rows="'+Math.min(8,text.split('\n').length+1)+'" readonly>'+esc(text)+'</textarea>'+button('copy','Copy commands'));
  const defaults=port=>({format:'layaider-setup-1',platform:'termux',ip:'127.0.0.1',port:port||7070,install:'layaider-service',workspace:'Layaider/Repositories',model:'openai/gpt-4.1-mini'});
  function validate(o){
    if(!o||o.format!=='layaider-setup-1'||!['termux','debian'].includes(o.platform)||o.ip!=='127.0.0.1'||
      !Number.isInteger(o.port)||o.port<1||o.port>65535)throw Error('Use a Layaider profile, 127.0.0.1 and port 1–65535.');
    for(const dir of [o.install,o.workspace])
      if(typeof dir!=='string'||dir.length>160||dir.split('/').some(p=>!/^[A-Za-z0-9][\w.-]*$/.test(p)))throw Error('Use folders relative to your private home. Use letters, digits, dots, underscores and hyphens.');
    if((o.install+'/').startsWith(o.workspace+'/')||(o.workspace+'/').startsWith(o.install+'/'))throw Error('Keep service and repository folders separate.');
    if(typeof o.model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._/:-]{0,119}$/.test(o.model))throw Error('Enter a provider/model identifier.');
    if(Object.keys(o).some(k=>!(Object.hasOwn(defaults(),k))))throw Error('Unexpected options. Import a settings export without commands or credentials.');
    return Object.fromEntries(Object.keys(defaults()).map(k=>[k,o[k]]));
  }
  function scripts(c){
    const deb=c.platform==='debian',dir='"$HOME/'+c.install+'"';
    const init=['set -eu','if [ ! -e '+dir+' ]; then git clone https://github.com/layaiderdev/Layaider.git '+dir+'; fi','cd '+dir,
      'test -f src/vault.py || { echo "Update Layaider to the matching release first."; exit 1; }',
      'if [ ! -e config.json ]; then', "python3 - <<'PY'",'import sys, os','sys.path.insert(0, "src")','import config',
      'cfg = config.run_first_time_init(os.getcwd(), interactive=False, answers={"git_workspace_root": os.path.expanduser("~/'+c.workspace+'")})',
      'cfg["server"].update(host="127.0.0.1", port='+c.port+')','config.save_config(cfg, os.getcwd())','PY',
      'else echo "Keeping existing config.json. Check the port and paths in Settings."; fi','python3 main.py'];
    const direct='cd '+dir+' && exec python3 main.py', launch=deb?"exec proot-distro login debian -- bash -lc '"+direct+"'":direct;
    const launcher=['mkdir -p "$HOME/.local/bin" "$HOME/.local/state"','cat > "$HOME/.local/bin/layaider-start" <<\'LAYAIDER\'',
      '#!/data/data/com.termux/files/usr/bin/bash','set -eu','umask 077','exec >> "$HOME/.local/state/layaider.log" 2>&1','date',launch,'LAYAIDER','chmod 700 "$HOME/.local/bin/layaider-start"'].join('\n');
    return {
      termux:'pkg update && pkg install python git tmux bash openssh libsodium'+(deb?' proot-distro':''),
      debian:'proot-distro install debian\nproot-distro login debian',
      packages:'apt-get update && apt-get install -y python3 python3-venv git tmux openssh-client libsodium-dev',
      server:'(\n'+init.join('\n')+'\n)',launcher,
      start:'bash "$HOME/.local/bin/layaider-start"',
      boot:'mkdir -p "$HOME/.termux/boot"\nln -s "$HOME/.local/bin/layaider-start" "$HOME/.termux/boot/50-layaider"',
      aider:['python3 -m venv "$HOME/.local/share/aider-venv"','"$HOME/.local/share/aider-venv/bin/python" -m pip install aider-chat',
        'mkdir -p "$HOME/.local/bin"','ln -s "$HOME/.local/share/aider-venv/bin/aider" "$HOME/.local/bin/aider"',
        'export PATH="$HOME/.local/bin:$PATH"','aider --version',
        'mkdir -p "$HOME/.config/layaider"','printf "%s\\n" "model: '+c.model+'" > "$HOME/.config/layaider/aider.yml"'].join('\n')
    };
  }
  async function open(ctx){
    if(document.getElementById('setupGuide'))return;
    const d=document.createElement('dialog');
    d.id='setupGuide';d.setAttribute('aria-label','Setup and recovery');
    document.body.append(d);
    let cfg=defaults(ctx.number), tab=tabs[ctx.tab]?ctx.tab:'guide', data, activity, working=false;
    try{cfg=validate(JSON.parse(localStorage.getItem(store)));}catch{}
    const get=k=>d.querySelector('#sg-'+k);
    const tell=s=>{if(d.open)d.querySelector('[role=status]').textContent=s;};
    const checked=k=>localStorage.getItem(store+'.'+cfg.platform+'.'+k)==='yes';
    const mark=(k,name)=>'<label><input type="checkbox" data-step="'+k+'" '+(checked(k)?'checked':'')+'> '+esc(name)+'</label>';
    const check=async()=>{data=await ctx.check();activity=null;};
    const post=(action,body={})=>ctx.post({action,...body,repo:data.repo||''});
    function guide(){
      const s=scripts(cfg), deb=cfg.platform==='debian';
      const steps=['tools','service','account','aider'],done=steps.filter(checked).length;
      return block('Choose how to work','<p>Phone Git works on its own. Choose a folder in Repositories, then use Sync to connect GitHub. Windows includes Python and Git. Use Desktop setup to change IP, port and workspace.</p>'+
        '<p>For optional Android services, follow the commands below in order. Choose Debian only if you want a separate Linux environment.</p>'+
        button('tab','Configure '+(deb?'Debian':'Termux')+' · '+cfg.port,'config',true)+link('releases','Stable downloads')+
        '<small>'+done+' of 4 steps marked complete on this device · Aider is optional</small><progress value="'+done+'" max="4"></progress>')+
        block('1 · Install the tools',link('termux','Download Termux')+(ctx.native?button('terminal','Open Termux'):'')+(deb?link('debian','Debian instructions'):'')+
          mark('tools','I installed the dependencies'))+
        code('Termux packages','Run in Termux. Review the package list before accepting.',s.termux)+
        (deb?code('Debian login','Skip the install line if Debian already exists.',s.debian)+code('Debian packages','Run inside Debian.',s.packages):'')+
        code('2 · Start Layaider','Run in '+(deb?'Debian':'Termux')+'. A fresh setup clones the main branch. Existing installs keep their paths and port. For the matching release, extract the bundled service ZIP into your install folder first.',s.server)+
        block('Check the dashboard',mark('service','The server printed its address')+button('connect','Check service at '+cfg.ip+':'+cfg.port,'',true)+button('tab','Check versions','health'))+
        block('3 · Add a connection','<p>For local Android projects, choose Sync → Phone connections. For server projects, use GitHub accounts. Save a separate name for each login or token. Link that connection to the target once. Tokens stay on the device that performs the operation.</p>'+mark('account','I connected my repository'))+
        block('4 · Aider (optional)','<p>Choose a trusted server repository. Install Aider in the same environment as the server. Add the model and encrypted key in Aider, create a blueprint, then launch it in Live. Termux may require native build tools. Try Debian if dependencies fail.</p>'+
          link('aider','Aider installation for Windows or Linux')+mark('aider','I launched a session'))+
        code('Aider environment','Run before starting Layaider. Ensure ~/.local/bin is in your login PATH. The generated YAML is for standalone Aider with --config ~/.config/layaider/aider.yml. Layaider uses your blueprint.',s.aider);
    }
    function configuration(){
      return block('Android service profile','<p>Set these before using the installation commands. Saving changes updates this guide. It leaves running services alone. The phone connects to loopback only.</p>'+
        '<label>Environment<select id="sg-platform"><option value="termux">Termux</option><option value="debian" '+(cfg.platform==='debian'?'selected':'')+'>Debian in Termux</option></select></label>'+
        field('ip','Local IP',cfg.ip)+field('port','Port',cfg.port)+field('install','Service folder under home',cfg.install)+field('workspace','Repository folder under home',cfg.workspace)+field('model','Aider model',cfg.model)+
        button('save','Save profile','',true)+button('export','Export saved JSON')+button('import','Review JSON import')+
        '<input hidden type="file" id="sg-file" accept=".json"><small>Only these settings are exported. No keys, account details, startup permissions or executable commands.</small>');
    }
    function startup(){
      const s=scripts(cfg);
      return block('Launch order','<p>Start Termux, then '+(cfg.platform==='debian'?'Debian, then ':'')+'Layaider. Managed services start in dependency order. Start a model session in Live when its repository is ready.</p>'+
        (ctx.native?button('terminal','Open Termux')+button('launch','Start installed service','',true):'')+
        button('connect','Retry connection')+button('check','Refresh startup log'))+
        (data?data.managed.map((r,i)=>block(r.name+' · '+(r.up?'Running':'Stopped'),
          '<label><input type="checkbox" id="sg-auto'+i+'" '+(r.auto?'checked':'')+'> Start with Layaider</label>'+
          '<label>Start after<select id="sg-after'+i+'"><option value="">No prerequisite</option>'+data.managed.filter(k=>k.id!==r.id).map(k=>'<option value="'+esc(k.id)+'" '+(r.after===k.id?'selected':'')+'>'+esc(k.name)+'</option>').join('')+'</select></label>'+
          button('startup','Save order',i)+(!r.up?button('start','Start or retry',i):''))).join('')+
          block('Last startup',facts((data.startup.events||[]).map(e=>[e.name,e.message]))+'<p>'+esc(data.serviceError||'Manage commands and view full logs in Servers.')+'</p>'):'')+
        code('Install the launcher','Run once in the regular Termux shell after setup. Review before replacing ~/.local/bin/layaider-start. Logs go to ~/.local/state/layaider.log.',s.launcher)+
        code('Manual start','In Termux, use this command or enable Termux command access for the APK. The optional Android button requires allow-external-apps=true in ~/.termux/termux.properties and permission for this app. Only grant trusted apps access.',s.start)+
        link('boot','Termux:Boot setup')+code('Optional start on boot','Install Termux:Boot from the same source as Termux and open it once. To disable, remove only the 50-layaider link.',s.boot);
    }
    function health(){
      if(!data)return block('Service checks','<p>Connect a service to inspect credentials, Git, Aider, installed versions and recovery points. For phone projects use Sync to export a ZIP or Git bundle, or import working files with a review.</p>'+button('check','Run diagnostics','',true)+button('tab','Setup guide','guide'));
      const versions=Object.entries(data.tools).map(([k,v])=>[k,v.version||(v.present?'Available':'Missing')]);
      return block('Installed versions',facts([['Layaider',data.version],...(ctx.native?[['APK',ctx.app.version]]:[]),['Service',data.address+':'+data.port],['Storage',data.space+' MiB free'],['Credentials',data.vault],...versions])+
        '<p>Git is required for sync. Aider is optional. For missing tools, use the setup commands or run the Windows installer again.</p>'+button('check','Recheck')+button('repair','Retry credential migration')+link('releases','Stable releases'))+
        block('Server repository',facts([['Workspace',data.workspace],['Active',data.repo||'None'],...data.health])+
          '<small>Upstream counts use the last fetch. Use Sync to review changes. Resolve any conflicts in Git before continuing.</small>')+
        block('Git recovery','<p>Backups include committed history. Uncommitted work, external LFS objects and separate submodule repositories need their own backup. Restoring creates a new folder and keeps the original intact.</p>'+
          (data.repo?button('backup','Back up commits','',true):'<small>Select a server repository to back it up.</small>')+
          data.backups.map((b,i)=>button('restore','Restore '+b.name+' · '+Math.ceil(b.bytes/1024)+' KiB',i)).join('')+
          '<small>Keep a separate off-device copy. Git history may contain sensitive data.</small>');
    }
    function github(){
      const a=activity;
      return block('GitHub Actions & releases','<p>Check the selected server target with its saved connection. GitHub handles workflow retries and release publication. Private repositories require read access to Actions and releases.</p>'+
        (data?facts([['Server repository',data.repo||'Select one first']]):'')+
        button('activity','Refresh GitHub','',true))+
        (a?block(a.slug, facts([['Latest stable',a.tag||a.releaseIssue||'None']])+
          (a.issue?'<p>'+esc(a.issue)+'</p>':'')+a.runs.map(r=>button('github',r.title+' · '+r.status,'actions/runs/'+r.id)).join('')+
          button('github','Manage workflows','actions')+button('github','Release history','releases')+button('github','Draft on GitHub','releases/new')):'');
    }
    function draw(){
      const view={guide,config:configuration,startup,health,github};
      d.innerHTML='<header><div class="guideBar"><h2>Setup & recovery</h2>'+button('close','Done')+'</div><div class="guideTabs">'+
        Object.entries(tabs).map(([k,t])=>'<button data-job="tab" data-key="'+k+'" aria-pressed="'+(tab===k)+'">'+t+'</button>').join('')+
        '</div><div role="status" aria-live="polite"></div></header><div class="guideBody">'+view[tab]()+'</div>';
      d.scrollTop=0;
    }
    function adopt(raw){
      const next=validate(raw);
      if(!confirm('Use '+next.platform+' at '+next.ip+':'+next.port+'?\nInstall ~/'+next.install+'\nWorkspace ~/'+next.workspace+'\nModel '+next.model+'\nThis replaces only guide settings.'))return;
      cfg=next;localStorage.setItem(store,JSON.stringify(cfg));draw();tell('Profile imported. Review the setup commands before applying.');
    }
    async function run(b){
      const op=b.dataset.job,k=b.dataset.key;
      if(op==='tab'){
        tab=k;draw();
        if(tab==='health'||tab==='startup'){
          tell('Checking service…');
          try{await check();draw();}catch(e){data=null;draw();tell(e.message);}
        }
        return;
      }
      if(op==='link'||op==='github'){
        const gh=op==='github', slug=gh?activity.slug:'';
        if(ctx.native)return ctx.rpc('guideLink',{link:gh?'github':k,slug,part:k});
        window.open(gh?'https://github.com/'+slug+'/'+k:links[k],'_blank','noopener,noreferrer');return;
      }
      if(op==='copy'){
        const t=b.previousElementSibling;t.select();
        try{await navigator.clipboard.writeText(t.value);tell('Commands copied.');}catch{
          tell(document.execCommand('copy')?'Commands copied.':'Select Copy from the text menu.');
        }
        return;
      }
      if(op==='terminal')return ctx.rpc('openTermux');
      if(op==='launch'){
        if(!confirm('Run ~/.local/bin/layaider-start in Termux? Only continue if you installed and trust this script.'))return;
        await ctx.rpc('startTermuxService');tell('Launch requested. Waiting for the local service…');
        await new Promise(ok=>setTimeout(ok,2800));
      }
      if(op==='connect'||op==='launch'){
        if(!await ctx.connect(cfg.port))throw Error('Service unavailable. Check the port, launcher and ~/.local/state/layaider.log, then retry.');
        await check();draw();tell('Connected to Layaider '+data.version);return;
      }
      if(op==='save'){
        const next=defaults();
        for(const name of Object.keys(next))if(name!=='format')next[name]=get(name).value.trim();
        next.port=Number(next.port);
        cfg=validate(next);localStorage.setItem(store,JSON.stringify(cfg));draw();tell('Saved on this device. Open Setup for your commands.');return;
      }
      if(op==='export'){
        if(ctx.native)return ctx.rpc('pick',{kind:'saveJSON',name:'Layaider-setup',document:cfg});
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(cfg,null,2)],{type:'application/json'}));
        a.download='Layaider-setup.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);return;
      }
      if(op==='import'){
        if(ctx.native)return adopt(await ctx.rpc('pick',{kind:'readJSON'}));
        get('file').click();return;
      }
      tell('Checking…');
      if(op==='check'){await check();draw();return;}
      if(op==='activity'){
        await check();
        if(!data.repo)throw Error('Select a server repository first.');
        activity=await post('activity');draw();return;
      }
      let args={};
      if(op==='restore'){
        const folder=prompt('Restore '+data.backups[k].name+' to a new folder under '+data.workspace+'? Enter a new folder name.');
        if(!folder){tell('Restore cancelled.');return;}
        args={folder,name:data.backups[k].name};
      }else if(op==='start'||op==='startup'){
        args={id:data.managed[k].id,auto:get('auto'+k).checked,after:get('after'+k).value};
      }
      const response=await post(op,args);await check();draw();tell(response.message);
    }
    d.onclick=async e=>{
      const b=e.target.closest('[data-job]');if(!b)return;
      if(b.dataset.job==='close'){d.close();return;}
      if(working)return;
      working=true;b.disabled=true;
      try{await run(b);}catch(error){tell(error.message);}finally{b.disabled=false;working=false;}
    };
    d.onchange=async e=>{
      const el=e.target;
      if(el.dataset.step){localStorage.setItem(store+'.'+cfg.platform+'.'+el.dataset.step,el.checked?'yes':'no');const scroll=d.scrollTop;draw();d.scrollTop=scroll;}
      if(el.id==='sg-file'&&el.files?.length){
        try{if(el.files[0].size>65536)throw Error();adopt(JSON.parse(await el.files[0].text()));}
        catch{tell('Invalid settings export. Check the file and values.');}finally{el.value='';}
      }
    };
    d.onclose=()=>d.remove();draw();d.showModal();
    if(tab!=='guide')d.querySelector('[aria-pressed=true]').click();
  }
  document.addEventListener('DOMContentLoaded',()=>{
    const grid=document.querySelector('[data-page="status"] .hla-grid');
    if(!grid)return;
    const entry=document.createElement('button');entry.className='guideLaunch';entry.textContent='Setup & recovery';
    grid.before(entry);
    async function call(body){
      const r=await fetch('/api/maintenance',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
      const data=await r.json();if(!r.ok)throw Error(data.error);return data;
    }
    entry.onclick=()=>open({check:()=>call(),post:call,number:Number(location.port)||7070,connect:async port=>{
      if(port!==Number(location.port))throw Error('Use the service address printed at launch.');
      return (await fetch('/api/ping')).ok;
    }});
  });
  return {open};
})();
