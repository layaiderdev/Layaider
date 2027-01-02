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
    const download=`import hashlib, io, json, os, pathlib, re, urllib.request, zipfile
def get(url,cap):
    with urllib.request.urlopen(url,timeout=60) as response:
        payload=response.read(cap+1)
        if len(payload)>cap: raise ValueError("Download too large")
        return payload
r=json.loads(get("https://api.github.com/repos/layaiderdev/Layaider/releases/latest",2000000))
tag=r["tag_name"]
if not re.fullmatch(r"v20[0-9]{2}[.][0-9]{2}[.][0-9]{2}[.][0-9]{1,3}",tag) or r["draft"] or r["prerelease"]:
    raise ValueError("Select a stable release")
name="Layaider-Service-"+tag+".zip"
asset=next(a for a in r["assets"] if a["name"]==name)
data=get("https://github.com/layaiderdev/Layaider/releases/download/"+tag+"/"+name,67108864)
if len(data)!=asset["size"] or asset["digest"]!="sha256:"+hashlib.sha256(data).hexdigest():
    raise ValueError("Release verification failed")
z=zipfile.ZipFile(io.BytesIO(data))
`;
    const install=`if [ ! -e ${dir} ]; then
python3 - ${dir} <<'PY'
${download}import sys, tempfile
root=pathlib.Path(sys.argv[1])
root.parent.mkdir(parents=True,exist_ok=True)
if root.exists() or root.is_symlink():
    raise ValueError("Installation folder already exists")
if not {"Layaider/main.py","Layaider/src/update.py","Layaider/src/vault.py"} <= set(z.namelist()):
    raise ValueError("Incomplete service release")
if sum(e.file_size for e in z.infolist())>134217728 or any(not n.startswith("Layaider/") or ".." in n.split("/") or chr(92) in n for n in z.namelist()):
    raise ValueError("Invalid release structure")
with tempfile.TemporaryDirectory(dir=root.parent) as temp:
    z.extractall(temp)
    source=pathlib.Path(temp)/"Layaider"
    if ('VERSION = "'+tag[1:]+'"') not in (source/"src"/"update.py").read_text():
        raise ValueError("Mismatched release version")
    source.rename(root)
print("Installed stable service",tag)
PY
fi`;
    const init=['set -eu','umask 077',install,'cd '+dir,
      'test -f src/vault.py || { echo "Update Layaider to the matching release first."; exit 1; }',
      'if [ ! -e config.json ]; then', "python3 - <<'PY'",'import sys, os','sys.path.insert(0, "src")','import config',
      'cfg = config.run_first_time_init(os.getcwd(), interactive=False, answers={"git_workspace_root": os.path.expanduser("~/'+c.workspace+'")})',
      'cfg["server"].update(host="127.0.0.1", port='+c.port+')','config.save_config(cfg, os.getcwd())','PY',
      'else echo "Keeping existing config.json. Check the port and paths in Settings."; fi','python3 main.py'];
    const direct='cd '+dir+' && exec python3 main.py', launch=deb?"exec proot-distro login debian -- bash -lc '"+direct+"'":direct;
    const launcher=['mkdir -p "$HOME/.local/bin" "$HOME/.local/state"','cat > "$HOME/.local/bin/layaider-start" <<\'LAYAIDER\'',
      '#!/data/data/com.termux/files/usr/bin/bash','# Layaider '+c.platform+' '+c.install+' '+c.port,'set -eu','umask 077','exec >> "$HOME/.local/state/layaider.log" 2>&1','date',launch,'LAYAIDER','chmod 700 "$HOME/.local/bin/layaider-start"'].join('\n');
    const setup=`set -eu
umask 077
mkdir -p "$HOME/.local/share/layaider-maintain"
cd "$HOME/.local/share/layaider-maintain"
python3 - <<'PY'
${download}for filename in ("offline.py","update.py"):
    block=z.read("Layaider/src/"+filename)
    compile(block,filename,"exec")
    pathlib.Path(filename+".new").write_bytes(block)
for filename in ("offline.py","update.py"):
    os.replace(filename+".new",filename)
print("Verified maintenance tools",tag)
PY`;
    const command='exec python3 "$HOME/.local/share/layaider-maintain/offline.py" '+dir+' '+c.port;
    const maintenance=`(
set -eu
umask 077
mkdir -p "$HOME/.local/bin"
${deb?"proot-distro login debian -- bash -s <<'DEBIAN'\n"+setup+"\nDEBIAN":"(\n"+setup+"\n)"}
cat > "$HOME/.local/bin/layaider-maintain" <<'LAUNCHER'
#!/data/data/com.termux/files/usr/bin/bash
# Layaider ${c.platform} ${c.install} ${c.port}
set -eu
${deb?"exec proot-distro login debian -- bash -lc '"+command+"'":command}
LAUNCHER
chmod 700 "$HOME/.local/bin/layaider-maintain"
echo "Ready. Run bash ~/.local/bin/layaider-maintain when the service is stopped."
)`;
    return {
      prepare:init.slice(0,-1).join("\n"),maintenance,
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
  function approve(text){
    return new Promise(resolve=>{
      const box=document.createElement('dialog');
      box.className='sg-approval';
      box.innerHTML='<h3>Review action</h3><p></p><form method="dialog"><button value="cancel" autofocus>Cancel</button><button value="proceed">Confirm</button></form>';
      box.querySelector('p').textContent=text;
      box.onclose=()=>{resolve(box.returnValue==='proceed');box.remove();};
      document.body.append(box);box.showModal();
    });
  }
  async function transfer(raw,password,encrypt){
    if(!window.crypto?.subtle)throw Error('Open on localhost or HTTPS for encrypted settings.');
    if(password.length<12)throw Error('Use a transfer passphrase with at least 12 characters.');
    const bytes=new TextEncoder();
    const random=n=>crypto.getRandomValues(new Uint8Array(n));
    const decode=x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0));
    const encode=x=>btoa(String.fromCharCode(...new Uint8Array(x)));
    const salt=encrypt?random(16):decode(raw.salt),iv=encrypt?random(12):decode(raw.iv);
    if(salt.length!==16||iv.length!==12)throw Error('Invalid encrypted profile.');
    const secret=await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},secret,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const format='layaider-locked-1', params={name:'AES-GCM',iv,additionalData:bytes.encode(format)};
    if(encrypt)return {format,salt:encode(salt),iv:encode(iv),body:encode(await crypto.subtle.encrypt(params,key,bytes.encode(JSON.stringify(validate(raw)))))};
    try{return validate(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(params,key,decode(raw.body)))));}
    catch{throw Error('Cannot open this profile. Check the passphrase and file.');}
  }
  async function open(ctx){
    if(document.getElementById('setupGuide'))return;
    const d=document.createElement('dialog');
    d.id='setupGuide';d.setAttribute('aria-label','Setup and recovery');
    document.body.append(d);
    let detailsChecked=0,cfg=defaults(ctx.number), tab=tabs[ctx.tab]?ctx.tab:'guide', data, activity, conflict, available, working=false;
    try{cfg=validate(JSON.parse(localStorage.getItem(store)));}catch{}
    const get=k=>d.querySelector('#sg-'+k);
    const tell=s=>{
      if(!d.open)return;
      const out=d.querySelector('[role=status]');out.textContent=s;
      if(!s||!window.LayaGuidance)return;
      const setup=d.querySelector('[data-job=tab][data-key=guide]');
      const config=d.querySelector('[data-job=tab][data-key=config]');
      const fields=/open setup|review the setup commands/i.test(s)?[['Setup commands',setup]]:
        /127\.0\.0\.1 and port/i.test(s)?[['IP address',get('ip')],['Port',get('port')],['Configuration',config]]:
        /folders relative|folders separate/i.test(s)?[['Service folder',get('install')],['Workspace',get('workspace')],['Configuration',config]]:
        /provider\/model/i.test(s)?[['Model',get('model')]]:
        /passphrase/i.test(s)?[['Transfer passphrase',d.querySelector('input[type=password]')],['Import profile',d.querySelector('[data-job=import]')]]:
        /check the service log/i.test(s)?[['Startup log',d.querySelector('[data-job=tab][data-key=startup]')]]:[];
      LayaGuidance.local(out,fields);
      if(!out.querySelector('.la-guide'))out.insertAdjacentHTML('beforeend',LayaGuidance.markup(s));
    };
    const checked=k=>localStorage.getItem(store+'.'+cfg.platform+'.'+k)==='yes';
    const mark=(k,name)=>'<label><input type="checkbox" data-step="'+k+'" '+(checked(k)?'checked':'')+'> '+esc(name)+'</label>';
    const check=async()=>{data=await ctx.check();activity=null;conflict=null;};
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
        code('2 · Start Layaider','Run in '+(deb?'Debian':'Termux')+'. A fresh setup downloads the latest stable service ZIP and checks its GitHub digest and version. Existing installs keep their paths and port. For the matching release, extract the bundled service ZIP into your install folder first.',s.server)+
        block('Check the dashboard',mark('service','The server printed its address')+button('connect','Check service at '+cfg.ip+':'+cfg.port,'',true)+button('tab','Check versions','health'))+
        block('3 · Add a connection','<p>For local Android projects, choose Connections → Phone connections. For server projects, use GitHub accounts. Save a separate name for each login or token. Link that connection to the target once. Tokens stay on the device that performs the operation.</p>'+mark('account','I connected my repository'))+
        block('4 · Aider (optional)','<p>Choose a trusted server repository. Install Aider in the same environment as the server. Add the model and encrypted key in Aider, create a blueprint, then launch it in Live. Termux may require native build tools. Try Debian if dependencies fail.</p>'+
          link('aider','Aider installation for Windows or Linux')+mark('aider','I launched a session'))+
        code('Aider environment','Run before starting Layaider. Ensure ~/.local/bin is in your login PATH. The generated YAML is for standalone Aider with --config ~/.config/layaider/aider.yml. Layaider uses your blueprint.',s.aider);
    }
    function configuration(){
      return block('Android service profile','<p>Set these before using the installation commands. Saving changes updates this guide. It leaves running services alone. The phone connects to loopback only.</p>'+
        '<label>Environment<select id="sg-platform"><option value="termux">Termux</option><option value="debian" '+(cfg.platform==='debian'?'selected':'')+'>Debian in Termux</option></select></label>'+
        field('ip','Local IP',cfg.ip)+field('port','Port',cfg.port)+field('install','Service folder under home',cfg.install)+field('workspace','Repository folder under home',cfg.workspace)+field('model','Aider model',cfg.model)+
        button('save','Save profile','',true)+'<label>Transfer passphrase<input type="password" autocomplete="new-password" id="sg-pass" placeholder="12 or more characters"></label>'+button('secure','Export encrypted JSON')+button('export','Export plain JSON')+button('import','Review JSON import')+
        '<input hidden type="file" id="sg-file" accept=".json"><small>Only these settings are exported. No keys, account details, startup permissions or executable commands.</small>');
    }
    function startup(){
      const s=scripts(cfg);
      return block('Launch order','<p>Start Termux, then '+(cfg.platform==='debian'?'Debian, then ':'')+'Layaider. Managed services start in dependency order. Start a model session in Live when its repository is ready.</p>'+
        (ctx.native?(ctx.serverSetup?button('serverSetup','Server setup'):'')+button('terminal','Open Termux')+button('launch','Start installed service','',true):'')+
        button('connect','Retry connection')+button('check','Refresh startup log'))+
        (ctx.native?code('Install both launchers','Run once in regular Termux after setting up the server. Replaces the private start and maintenance scripts for '+cfg.platform+' · ~/'+cfg.install+' · port '+cfg.port+'. Review and run again after a profile change.','(\nset -eu\n'+s.maintenance+'\n'+s.launcher+'\n)'):'')+
        automation()+(data?data.managed.map((r,i)=>block(r.name+' · '+(r.up?'Running':'Stopped'),
          '<label><input type="checkbox" id="sg-auto'+i+'" '+(r.auto?'checked':'')+'> Start with Layaider</label>'+
          '<label>Start after<select id="sg-after'+i+'"><option value="">No prerequisite</option>'+data.managed.filter(k=>k.id!==r.id).map(k=>'<option value="'+esc(k.id)+'" '+(r.after===k.id?'selected':'')+'>'+esc(k.name)+'</option>').join('')+'</select></label>'+
          button('startup','Save order',i)+(!r.up?button('start','Start or retry',i):''))).join('')+
          block('Last startup',facts((data.startup.events||[]).map(e=>[e.name,e.message]))+'<p>'+esc(data.serviceError||'Manage commands and view full logs in Servers.')+'</p>'):'')+
        code('Stopped service updater · '+cfg.platform,'Check the installation folder and port in the profile first. Run once in regular Termux to download and verify the stable GitHub maintenance tools. Requires Python in the target environment. Keep this private launcher outside the service.',s.maintenance)+
        code('Update or recover','Stop Layaider and finish Aider first. Use Enter for the stable release, T for a tag, L for a trusted ZIP or folder in this environment, R for rollback. Check the preview before typing INSTALL.','bash ~/.local/bin/layaider-maintain')+
        (ctx.native?button('maintain','Open updater in Termux'):'')+
        code('Install the launcher','Run once in the regular Termux shell after setup. Review before replacing ~/.local/bin/layaider-start. Logs go to ~/.local/state/layaider.log.',s.launcher)+
        code('Manual start','In Termux, use this command or enable Termux command access for the APK. The optional Android button requires allow-external-apps=true in ~/.termux/termux.properties and permission for this app. Only grant trusted apps access.',s.start)+
        link('boot','Termux:Boot setup')+code('Optional start on boot','Install Termux:Boot from the same source as Termux and open it once. To disable, remove only the 50-layaider link.',s.boot);
    }
    function health(){
      if(!data)return block('Service checks','<p>Connect a service to inspect credentials, Git, Aider, installed versions and recovery points. For phone projects use Sync to export a ZIP or Git bundle, or import working files with a review.</p>'+button('check','Run diagnostics','',true)+button('tab','Setup guide','guide'));
      const versions=Object.entries(data.tools).map(([k,v])=>[k,v.version||(v.present?'Available':'Missing')]);
      return block('Installed versions',facts([['Layaider',data.version],...(ctx.native?[['APK',ctx.app.version]]:[]),['Service',data.address+':'+data.port],['Storage',data.space+' MiB free'],['Credentials',data.vault],...versions])+
        '<p>Git is required for sync. Aider is optional. For missing tools, use the setup commands or run the Windows installer again.</p>'+button('check','Recheck')+button('repair','Retry credential migration')+link('releases','Stable releases'))+
        repairs()+block('Server repository',facts([['Workspace',data.workspace],['Active',data.repo||'None'],...data.health])+
          '<small>Upstream counts use the last fetch. Use Sync to review changes. Resolve any conflicts in Git before continuing.</small>')+
        block('Git recovery','<p>Backups include committed history. Uncommitted work, external LFS objects and separate submodule repositories need their own backup. Restoring creates a new folder and keeps the original intact.</p>'+
          (data.repo?button('backup','Back up commits','',true):'<small>Select a server repository to back it up.</small>')+
          data.backups.map((b,i)=>button('restore','Restore '+b.name+' · '+Math.ceil(b.bytes/1024)+' KiB',i)).join('')+
          '<small>Keep a separate off-device copy. Git history may contain sensitive data.</small>');
    }
    function automation(){
      const x=data?.device;
      if(!x)return '';
      const a=x.auto;
      return block('Aider at service startup',facts([['Current plan',a.blueprint?a.blueprint+' · '+a.repo:'Off'],['Last check',x.launch]])+
        '<p>Runs only with the selected clean repository and saved blueprint. A model session can use paid services. Check the repository before enabling.</p>'+
        '<label>Blueprint<select id="sg-blueprint"><option value="">Off</option>'+x.blueprints.map(name=>'<option '+(a.repo===data.repo&&a.blueprint===name?'selected':'')+' value="'+esc(name)+'">'+esc(name)+'</option>').join('')+'</select></label>'+
        button('autoAider','Save startup choice'));
    }
    function repairs(){
      const x=data.device;if(!x)return '';
      const p=x.schedule;
      return block('Update & repair',button('versions','Check stable versions')+
        (available?facts([['Latest stable',available.tag],['Downloads',available.assets.join(' · ')],['Installed service','v'+data.version],['Update status',data.update?.phase||'Unknown']]):'')+
        '<p>Use Windows updates on Home, Updates in the APK or Settings for the Python service. Install missing packages on the server only after reviewing the command.</p>'+
        Object.entries(x.installers).map(([k,cmd])=>button('installTool',cmd,k)).join('')+
        '<small>'+esc(x.installation||'If your package manager is unavailable, see Setup for manual commands.')+'</small>'+button('tab','Installation guide','guide'))+
        (data.repo?block('Backup schedule','<p>'+esc(data.repo)+'</p><label>While the service runs<select id="sg-hours">'+[[0,'Off'],[1,'Hourly'],[6,'Every 6 hours'],[24,'Daily'],[168,'Weekly']].map(([v,t])=>'<option value="'+v+'" '+((p.hours||0)===v?'selected':'')+'>'+t+'</option>').join('')+'</select></label>'+
          field('keep','Scheduled copies to keep · 1 to 50',p.keep||7)+button('schedule','Save schedule')+
          '<small>Old scheduled copies are removed after a successful backup. Manual copies are kept. '+esc(p.message||'')+'</small>'+
          (p.next?facts([['Next check',new Date(p.next*1000).toLocaleString()]]):'')):'')+
        (data.conflicts?.length?block('Unresolved Git files','<p>Choose a file to review both sides. Edits need a separate stage and continue in Git.</p>'+
          data.conflicts.map((path,i)=>button('conflict',path,i)).join('')):'')+
        (conflict?block(conflict.name,'<p>During rebase, stage 2 is the destination and stage 3 is the replayed change. Review both before saving.</p>'+
          ['ours','theirs'].map((name,i)=>'<details><summary>Stage '+(i+2)+' · '+name+'</summary><pre>'+esc(conflict[name])+'</pre>'+button('take','Use this version in editor',name)+'</details>').join('')+
          '<label>Proposed text<textarea id="sg-resolution" rows="12">'+esc(conflict.current)+'</textarea></label>'+button('resolve','Review and save file')):'');
    }
    function github(){
      const a=activity;
      const intro=block('GitHub Actions & releases','<p>Inspect the current server target. To run workflows, save a GitHub HTTPS connection with Actions write access. Publishing requires Contents write access.</p>'+
        (data?facts([['Server copy',data.repo||'Select one first']]):'')+button('activity','Refresh GitHub','',true));
      if(!a)return intro;
      const own=a.slug.toLowerCase()==='layaiderdev/layaider';
      return intro+block(a.slug,facts([['Branch',a.branch],['Commit',a.head?.slice(0,12)||'Unknown'],['Account',a.login],['Token expiry',a.credential.expiry],
        ['Reported scopes',a.credential.scopes],['Repository roles',a.permissions.join(', ')||'Unknown'],['Stable release',a.tag||'None found']])+
        '<small>Repository roles can exceed the permissions of a fine-grained token. GitHub may omit the expiry date.</small>'+
        a.issues.map(x=>'<p>'+esc(x)+'</p>').join(''))+
        block('GitHub Pages',facts([['Source',a.pages],['Build',a.pageStatus]])+
          (a.pages==='legacy'?'<p>Branch publishing can overwrite a custom deployment. Switch only if a Pages workflow exists. Then run that workflow.</p>'+button('pagesSwitch','Review switch to GitHub Actions'):'')+
          (own?'<small>The stable pipeline checks the deployed homepage and files before releasing.</small>':''))+
        block('Recent runs',a.runs.map((r,i)=>'<div class="sg-run"><strong>'+esc(r.title)+'</strong><p>'+esc([r.status,r.branch,r.sha?.slice(0,8)].join(' · '))+'</p>'+
          button('jobs','Steps',i)+button('github','Open run','actions/runs/'+r.id)+(r.status==='failure'?button('retry','Retry failed jobs',i):'')+
          (r.jobs?facts(r.jobs.map(j=>[j.name,[j.state,...j.steps].join(' · ')])):'')+'</div>').join('')+button('github','All runs','actions'))+
        block('Run a workflow','<p>Only workflows with manual dispatch enabled accept requests. Use non-secret inputs. Leave blank to use defaults.</p>'+
          '<label>Inputs · JSON<textarea id="sg-inputs" rows="2" placeholder="{}"></textarea></label>'+
          a.workflows.map((w,i)=>button('dispatch',w.name,i)).join(''))+
        block('Stable releases',(own?'<p>Layaider publishes through the stable workflow after Pages, Android signing and Windows checks.</p>':
          field('tag','New version tag','')+'<label>Release notes<textarea rows="3" id="sg-notes"></textarea></label>'+button('draft','Create draft')+
          a.drafts.filter(r=>r.target===a.head).map(r=>button('publishDraft','Review publication of '+r.tag,r.id)).join(''))+
          button('github','Release history','releases'));
    }
    async function githubAction(op,k){
      const a=activity,r=a.runs[k],w=a.workflows[k];
      const payload={slug:a.slug,branch:a.branch,head:a.head,login:a.login,connection:a.connection,revision:a.revision,repoId:a.repoId};
      let label='';
      if(op==='jobs'){
        r.jobs=(await post('jobs',{...payload,id:r.id})).jobs;
        const scroll=d.scrollTop;draw();d.scrollTop=scroll;return;
      }
      if(op==='dispatch'){
        const inputs=JSON.parse(get('inputs').value.trim()||'{}');
        Object.assign(payload,{id:w.id,path:w.path,inputs});
        label='Run '+w.name+' ('+w.path+') with '+JSON.stringify(inputs)+'? This can publish builds and use Actions minutes.';
      }else if(op==='retry'){
        Object.assign(payload,{id:r.id,sha:r.sha});
        label='Retry failed jobs for '+r.title+' at '+r.sha+' on '+r.branch+'?';
      }else if(op==='pagesSwitch'){
        label='Change Pages publishing from branch to GitHub Actions? The site will depend on its deployment workflow.';
      }else if(op==='draft'){
        Object.assign(payload,{tag:get('tag').value.trim(),notes:get('notes').value});
        label='Create a draft for '+payload.tag+'?';
      }else{
        const release=a.drafts.find(r=>String(r.id)===k);
        Object.assign(payload,{id:release.id,tag:release.tag});
        label='Publish '+release.tag+' as a stable release? This makes the draft and its assets public in a public repository.';
      }
      const summary=a.slug+' · @'+a.login+'\n'+a.branch+' · '+a.head+'\n\n'+label;
      if(!await approve(summary)){tell('Cancelled.');return;}
      tell('Requesting GitHub action…');
      const result=await post(op,{...payload,confirm:true});
      activity=null;draw();tell(result.message);
    }
    function draw(){
      const view={guide,config:configuration,startup,health,github};
      d.innerHTML='<header><div class="guideBar"><h2>Setup & recovery</h2>'+button('close','Done')+'</div><div class="guideTabs">'+
        Object.entries(tabs).map(([k,t])=>'<button data-job="tab" data-key="'+k+'" aria-pressed="'+(tab===k)+'">'+t+'</button>').join('')+
        '</div><div role="status" aria-live="polite"></div></header><div class="guideBody">'+view[tab]()+'</div>';
      d.scrollTop=0;
    }
    function password(){
      const p=get('pass');const v=p.value;p.value='';return v;
    }
    async function adopt(raw){
      const next=raw?.format==='layaider-locked-1'?await transfer(raw,password(),false):validate(raw);
      if(!await approve('Use '+next.platform+' at '+next.ip+':'+next.port+'?\nInstall ~/'+next.install+'\nWorkspace ~/'+next.workspace+'\nModel '+next.model+'\nThis replaces only guide settings.'))return;
      cfg=next;localStorage.setItem(store,JSON.stringify(cfg));draw();tell('Profile imported. Review the setup commands before applying.');
    }
    async function run(b){
      const op=b.dataset.job,k=b.dataset.key;
      if(op==='serverSetup'&&ctx.serverSetup){d.close();return ctx.serverSetup();}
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
      if(op==='maintain'){
        if(!confirm('Open your installed ~/.local/bin/layaider-maintain launcher in Termux? Review and approve the update there.'))return;
        await ctx.rpc('maintainTermux');return tell('Maintenance requested. Check the Termux session for the preview and result.');
      }
      if(op==='launch'){
        if(!confirm('Run ~/.local/bin/layaider-start in Termux? Only continue if you installed and trust this script.'))return;
        await ctx.rpc('startTermuxService',{expected:'# Layaider '+cfg.platform+' '+cfg.install+' '+cfg.port});tell('Launch requested. Waiting for the local service…');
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
      if(op==='export'||op==='secure'){
        if(op==='export'&&!await approve('Export saved service settings in plain text? Credentials are always excluded.'))return;
        const payload=op==='secure'?await transfer(cfg,password(),true):cfg;
        const file=op==='secure'?'Layaider-setup-locked':'Layaider-setup';
        if(ctx.native)return ctx.rpc('pick',{kind:'saveJSON',name:file,document:payload});
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
        a.download=file+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);return;
      }
      if(op==='import'){
        if(ctx.native)return adopt(await ctx.rpc('pick',{kind:'readJSON'}));
        get('file').click();return;
      }
      tell('Checking…');
      if(op==='check'){await check();draw();return;}
      if(op==='activity'){
        if(activity&&Date.now()-detailsChecked<60000){
          tell('Showing the last result · '+new Date(detailsChecked).toLocaleTimeString()+'. Refresh available after one minute.');return;
        }
        await check();
        if(!data?.device)throw Error('Connect the matching Layaider service to use GitHub controls. Update older services with the service ZIP.');
        if(!data.repo)throw Error('Select a server repository first.');
        activity=await post('activity');detailsChecked=Date.now();draw();return;
      }
      if(['jobs','dispatch','retry','draft','publishDraft','pagesSwitch'].includes(op))return githubAction(op,k);
      if(op==='versions'){available=await post(op);draw();tell('Latest stable release · '+available.tag);return;}
      if(op==='conflict'){
        const name=data.conflicts[k];conflict={name,...await post('conflict',{name})};draw();get('resolution').focus();return;
      }
      if(op==='take'){
        if(await approve('Replace the editor draft with '+k+'? The working file stays unchanged until Save.'))get('resolution').value=conflict[k];
        tell('');return;
      }
      let args={};
      if(op==='resolve'){
        args={name:conflict.name,stamp:conflict.stamp,content:get('resolution').value};
        if(!await approve('Write your proposed resolution to '+conflict.name+' in '+data.repo+'? The index will stay unresolved until you stage the file.'))return tell('Cancelled.');
      }
      if(op==='autoAider'){
        const blueprint=get('blueprint').value;
        if(blueprint&&!await approve('Automatically launch '+blueprint+' in '+data.repo+' on service startup? Only enable this for a trusted checkout. Provider fees may apply.'))return tell('Cancelled.');
        args={blueprint};
      }
      if(op==='installTool'){
        const command=data.device.installers[k];
        if(!await approve('Install packages in the server environment? Review the package manager command.\\n'+command))return tell('Cancelled.');
        args={tool:k,command};
      }
      if(op==='schedule'){
        args={hours:Number(get('hours').value),keep:Number(get('keep').value)};
        if(args.hours&&!await approve('Back up commits from '+data.repo+' every '+args.hours+' hours and keep the latest '+args.keep+' scheduled copies? Older scheduled copies will be deleted after a successful backup.'))return tell('Cancelled.');
      }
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
      try{await window.LayaActivity.track(tab==='github'?'GitHub details':'Setup & recovery',()=>run(b),{page:true});}catch(error){tell(error.message);}finally{b.disabled=false;working=false;}
    };
    d.onchange=async e=>{
      const el=e.target;
      if(el.dataset.step){localStorage.setItem(store+'.'+cfg.platform+'.'+el.dataset.step,el.checked?'yes':'no');const scroll=d.scrollTop;draw();d.scrollTop=scroll;}
      if(el.id==='sg-file'&&el.files?.length){
        try{if(el.files[0].size>65536)throw Error("File too large.");await adopt(JSON.parse(await el.files[0].text()));}
        catch(e){tell(e.message||'Check file and settings.');}finally{el.value='';}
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
  function profile(port){
    try{return validate(JSON.parse(localStorage.getItem(store)))}catch{return defaults(port)}
  }
  function match(info){
    if(!info.installFolder)throw Error('The installation must be under your private home folder.');
    const p=validate({...profile(info.port),install:info.installFolder,port:info.port,platform:info.platform,
      ...(info.workspaceFolder?{workspace:info.workspaceFolder}:{})});
    localStorage.setItem(store,JSON.stringify(p));
  }
  // Assemble only from the bundled Python module, validated profile fields and fixed commands.
  function automatic(profile,helper,action='setup'){
    const c=validate(profile),s=scripts(c),deb=c.platform==='debian';
    if(!['setup','enable','disable','restore'].includes(action))throw Error('Unknown setup action.');
    const cut=helper.indexOf('\n_pending = None'),entry=helper.lastIndexOf('\nif __name__');
    if(cut<100||entry<=cut)throw Error('Reinstall the signed app to repair the setup helper.');
    const engine=helper.slice(0,cut)+helper.slice(entry);
    const cmd=["bash <<'LAYAIDER_SETUP'",'set -eu','umask 077',
      'case "$PREFIX" in */com.termux/files/usr) ;; *) echo "Open the regular Termux shell outside Debian."; exit 1;; esac',
      'cd "$HOME"'];
    if(action==='setup'){
      cmd.push('missing=""','for p in python git tmux bash openssh libsodium'+(deb?' proot-distro':'')+'; do',
        '  dpkg-query -W -f=\'$'+'{Status}\' "$p" 2>/dev/null | grep -qx "install ok installed" || missing="$missing $p"',
        'done','if [ -n "$missing" ]; then pkg update -y </dev/tty && pkg install -y $missing </dev/tty || exit 1; fi');
      if(deb)cmd.push("proot-distro login debian -- bash -se <<'LAYAIDER_DEBIAN'",
        'umask 077','if ! command -v python3 >/dev/null || ! command -v git >/dev/null || ! command -v tmux >/dev/null || ! dpkg -s libsodium-dev >/dev/null 2>&1; then',
        s.packages+' </dev/tty || exit 1','fi');
      else cmd.push('(');
      cmd.push("python3 -I - <<'CHECK_PATHS'",'from pathlib import Path','home=Path.home().resolve()',
        'for rel in '+JSON.stringify(['.layaider/device.json',c.install,c.install+'/config.json',c.install+'/src/config.py',c.install+'/main.py',c.workspace,'.local/share/layaider-maintain'])+':',
        '    path=home','    for part in rel.split("/"):','        path=path/part',
        '        if path.is_symlink(): raise ValueError("Linked path. Review "+str(path))','import json','device=home/".layaider/device.json"',
        'if device.is_file() and not (home/"'+c.install+'/config.json").exists():',
        '    prior=json.loads(device.read_text()).get("paths",{}).get("install_path")',
        '    if prior and Path(prior).expanduser().resolve()!=home/"'+c.install+'" and Path(prior).expanduser().is_dir():',
        '        raise ValueError("Existing installation at "+prior+". Match your profile before installing.")','CHECK_PATHS',
        s.prepare.replaceAll('python3 - ','python3 -I - '));
      if(deb)cmd.push("python3 -I - <<'CHECK_DEBIAN'",engine.slice(0,engine.indexOf('\nif __name__')),
        'root=Path.cwd()','check_install(root,'+c.port+')','for name in ("offline.py","update.py"):',
        '    data=read(root/"src"/name)','    compile(data,name,"exec")',
        '    write(private_path(Path.home(),".local/share/layaider-maintain/"+name),data)','CHECK_DEBIAN','LAYAIDER_DEBIAN');
      else cmd.push(')');
    }else cmd.push('command -v python3 >/dev/null || { echo "Use the Android file picker or install Python first."; exit 1; }');
    cmd.push("python3 -I - "+action+" "+c.platform+" "+c.install+" "+c.port+" <<'LAYAIDER_HELPER'",engine,'LAYAIDER_HELPER');
    if(action==='setup')cmd.push('if python3 -I -c \'import socket; s=socket.socket(); s.settimeout(2); raise SystemExit(s.connect_ex(("127.0.0.1",'+c.port+')) != 0)\'; then',
      '  echo "Port already in use. Return to Layaider to verify the running server."','else',
      '  echo "Starting server. Return to Layaider for verification. Check ~/.local/state/layaider.log if needed."',
      '  exec bash "$HOME/.local/bin/layaider-start" </dev/tty','fi');
    return cmd.concat('LAYAIDER_SETUP','').join('\n');
  }
  return {open,profile,match,automatic};
})();
