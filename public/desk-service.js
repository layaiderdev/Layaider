/* Shared workspace views for the selected Layaider server. */
'use strict';
window.ServiceDesk = ({gitSections,syncView,setContext,muted,quickCheck,backgroundSync,clearDraft,fold,copyStatus,load,save,small,afterCommit,api,E,btn,card,row,actions,hint,badge,field,dialog,close,value,
                       notify,reload,head,select,advanced,ctx,navigate}) => {
  const source = () => JSON.stringify([ctx.port, ctx.boot, ctx.active]);
  const more = (key='serverRepos',label='Server repositories') => btn('svc-advanced',label,'link',key);
  const server = () => badge(document.documentElement.hasAttribute('data-desktop')?'This PC':'Server', 'server');
  const button = (name, label, arg = '') => btn('svc-' + name, label, 'primary', arg);
  const path = () => ctx.active || '';
  const post = (route, body = {}) => api(route, {...body, expectedRepo:path()});
  const required = (id, label) => {
    const text = value(id).trim();
    if (!text) throw Object.assign(new Error('Enter ' + label + '.'),{field:id});
    return text;
  };
  const author = s => [s.name,s.email].filter(Boolean).join(' · ') || 'Identity unset';
  const count = s => s.ahead == null ? 'No upstream comparison' : s.ahead + ' ahead · ' + s.behind + ' behind';
  const join = (rows, render) => rows.map(render).join('');
  const history = commits => join(commits, c =>
    '<div class="history"><code>' + E(c.hash.slice(0,10)) + '</code><p>' + E(c.subject) +
    '</p><small>' + E(c.author + ' · ' + c.rel) + '</small></div>');
  const empty = title => head(title,'Select a server repository to continue.',server()) +
    card('Server repositories', actions(button('new','New repository'), btn('svc-clone','Clone GitHub'), more()));

  // Each dialog binds its callbacks to the source reviewed by the user. Never
  // recover a previous confirmation after switching port, boot or repository.
  let pending, serial = 0;
  function prompt(title, body, label, submit, extra = '') {
    const key = String(++serial);
    pending = {key, submit, source:source()};
    dialog(title, body, extra + button('confirm', label, key));
  }
  async function finish(message) {
    close();
    await reload();
    notify(message);
  }
  async function opened(result) {
    if (!result.active) throw new Error('Check the active repository on the server.');
    close();
    await select(result.active);
    notify(result.warning || 'Opened ' + result.active);
  }
  function init(existingOnly=false) {
    prompt(existingOnly?'Open existing repository':'New repository or initialise folder', field('svc-path','Folder','','text','my-project') +
      hint('Enter a name or a full server path. An existing folder keeps its files.'),
      'Review', () => {
        const folder = required('svc-path','a repository folder');
        if (folder.split(/[\\/]/).some(p => p === '..' || p.toLowerCase() === '.git') || folder === '.')
          throw new Error('Choose a project folder outside Git metadata.');
        prompt(existingOnly?'Open this Git repository?':'Initialise Git here?', row(folder, 'Create or open this repository on the server.',server()),
          existingOnly?'Open':'Initialise and open', async () => opened(await post('repo/init',{path:folder,existingOnly,clientOnly:!!ctx.copyVersion})));
      });
  }
  async function github(clone,choose=false,connection=null) {
    const s = clone ? {} : await api('sync/status');
    const t = s.target?.host?.toLowerCase()==='github.com' ? s.target : null;
    const preferred = connection ?? t?.connectionId ?? s.preferredId;
    const saveOnly = choose && !s.target && !s.remote;
    const profiles = (await post('sync/connection-list')).connections
      .filter(c => (c.host || 'github.com').toLowerCase() === 'github.com' && ['ssh','https'].includes(c.method) && Number.isInteger(c.id))
      .map(c => ({id:c.id, label:[c.label,c.username,c.method].filter(Boolean).join(' · ')}));
    const found = profiles.some(c=>c.id===preferred);
    const options = join(profiles,c => '<option value="' + c.id + '"' + (preferred===c.id?' selected':'') + '>' + E(c.label) + '</option>');
    const picker = '<label class="field">Server connection<select id="svc-account">' +
      (!found && (profiles.length || preferred!=null) ? '<option value="choose" selected disabled>Choose a GitHub profile</option>' : '') +
      '<option value="">Public access · read only</option>' + options + '</select></label>';
    const destination = clone ? field('svc-path','New server folder','','text','Defaults to repository name') :
      row('Server repository',path());
    if (saveOnly) {
      prompt('Choose GitHub account',destination+picker+hint('Save a login for setup before adding a remote. Public access clears your selection.'),
        'Save selection',async()=>{
          const account=value('svc-account');
          if(account==='choose')throw new Error('Choose a saved account or public access.');
          await post('sync/prefer-connection',{connectionId:account?Number(account):null,previous:s.preferredId??null});
          await finish(account?'Account saved for setup. Connect GitHub in Sync when ready.':'Selection cleared.');
        },more('accounts','GitHub accounts'));
      return;
    }
    prompt(clone ? 'Clone from GitHub' : 'Connect to GitHub',
      destination + picker + field('svc-url','GitHub repository',t?t.owner+'/'+t.repo:'','text','owner/repo or https://github.com/owner/repo') +
      field('svc-ref','Branch (optional)',t?.branch||'','text','GitHub default') +
      field('svc-remote','Remote name',t?.remoteName||'origin') +
      hint('Manage server profiles in GitHub accounts. Use Sync tools to create a GitHub repository.'),
      clone ? 'Review clone' : 'Check access', async () => {
        const slug = required('svc-url','a GitHub repository')
          .replace(/^https:\/\/github\.com\//i,'').replace(/\/$/,'').replace(/\.git$/i,'');
        if (!/^[\w.-]+\/[\w.-]+$/.test(slug) || slug.split('/').some(x => x === '.' || x === '..'))
          throw new Error('Use owner/repository or a GitHub HTTPS address.');
        const [owner,repo] = slug.split('/');
        const account = value('svc-account');
        const profile = profiles.find(c => String(c.id) === account);
        if (!profile && account !== '') throw new Error('Choose a GitHub profile or public access.');
        const body = {owner,repo,connectionId:profile ? profile.id : null,branch:value('svc-ref').trim(),
          remoteName:required('svc-remote','a remote name'),makeDefault:true};
        let detail;
        if (clone) {
          body.clientOnly=!!ctx.copyVersion;
          body.path = value('svc-path').trim() || repo;
          detail = hint('The server checks GitHub access before cloning. Choose a new folder under an existing parent.');
        } else {
          const check = await post('sync/target-test', body);
          body.branch ||= check.defaultBranch || (check.heads ? '' : 'main');
          detail = hint(check.heads ? 'Connect and fetch without changing your files.' :
            'GitHub is empty. Connect now, make a first commit in Git, then review the push here.');
          if (check.login) detail = row('Verified GitHub account',check.login) + detail;
        }
        prompt(clone ? 'Clone on the server?' : 'Set the default sync target?',
          row(slug,body.remoteName + ' · ' + (body.branch || 'GitHub default'),server()) +
          row('Server folder',body.path || path()) +
          row('Connection',profile ? profile.label : 'Public access · read only') + detail,
          clone ? 'Clone and open' : 'Connect', async () => {
            const result = await post(clone ? 'sync/github-clone' : 'sync/github-setup',body);
            if (clone) return opened(result);
            await finish(result.warning || result.message || 'Connected to GitHub.');
          });
      }, more('accounts','GitHub accounts'));
  }

  let reviewState;
  const leaveKey=()=>JSON.stringify(['left',ctx.port,path(),reviewState.branch]);
  const left=()=>new Set(load(leaveKey(),[]));
  const selectedFiles=()=>[...document.querySelectorAll('#page [data-work-file]:checked')].map(x=>x.dataset.workFile);
  const eligible=()=>{
    const skip=left();
    return reviewState.plan?.files.filter(f=>!skip.has(f))||[];
  };
  function selectReview(){
    const c=reviewState;
    if(!c||c.staged.length||!c.plan||c.plan.paused)return;
    const included=new Set(selectedFiles());
    save(leaveKey(),c.plan.files.filter(f=>!included.has(f)));
    const count=included.size;
    document.querySelectorAll('#page [data-act=svc-batch],#page [data-act=svc-next]').forEach(b=>{
      b.disabled=!count;
      if(b.dataset.act==='svc-batch')b.textContent='Review commit · '+count;
    });
    const summary=document.getElementById('counts');
    if(summary)summary.textContent=count+' to commit · '+(c.plan.files.length-count)+' left for later';
    const review=document.querySelector('#page [data-file-summary]');
    if(review)review.textContent='Review files · '+count+' selected';
    for(const el of document.querySelectorAll('#page [data-work-file]')){
      const b=el.closest('.la-change').querySelector('[data-toggle]');
      if(b)b.textContent=el.checked?'Leave':'Include';
    }
  }
  function serverSummary(c,s){
    return copyStatus({branch:s.branch||c.branch,account:s.connectionLabel||s.preferredLabel,author:author(s),
      pending:c.reviewCount??new Set([...c.staged,...c.modified].map(x=>x.file).concat(c.untracked)).size,staged:c.staged.length,
      stashes:s.stashes?.length||0,ahead:s.ahead,behind:s.behind,remote:s.url,issue:s.operation});
  }
  function change(item,staged=false,untracked=false){
    const f=untracked?item:item.file;
    const summary=untracked?'New file':item.add==null?'Binary':'+'+item.add+' · −'+item.del;
    const allowed=!reviewState.staged.length&&!reviewState.plan?.paused&&reviewState.plan?.files.includes(f),later=!staged&&left().has(f),detail=(label,op)=>btn('svc-decision',label,'link',op+'|'+f);
    return '<div class="la-change"><label class="check">'+(allowed?'<input type="checkbox" data-work-file="'+E(f)+'" '+(!later?'checked':'')+'>':'')+'<span><b>'+E(f)+'</b>'+
      small(summary+(staged?' · Staged':!allowed?' · Outside commit selection':''))+'</span></label>'+
      actions(untracked?'':btn(staged?'svc-staged-diff':'svc-diff','Compare','link',f),
        btn(staged?'svc-unstage':'svc-stage',staged?'Unstage':'Stage','',f),
        allowed?'<button data-act="svc-toggle" data-toggle data-arg="'+E(f)+'">'+(later?'Include':'Leave')+'</button>':'',
        untracked?detail('Ignore','ignore'):'')+
      fold('All file options',actions(!staged&&!untracked&&ctx.reviewPaths?btn('svc-hunks','Stage sections','link',f):'',detail('Stash','stash'),detail('Discard with backup','discard'),
        untracked?detail('Ignore extension','extension')+detail('Ignore folder','folder'):detail('Stop tracking','untrack'),
        btn('svc-fileHistory','History','link',f),btn('serverCompare','Compare & restore','link',f)))+ '</div>';
  }
  function stashList(s){
    return fold('Stashes · '+(s.stashes?.length||0),(s.stashes||[]).map(x=>row(x.title,x.id.slice(0,10),btn('svc-decision','Restore with staging','link','restoreStash|'+x.id))).join('')||
      hint('Stash a selection or use Safe rebase to protect pending work.'));
  }
  async function git(){
    if(!path())return empty('Git');
    const c=reviewState=await api('git/changes?review=1');
    if(!c.repo)return empty('Git');
    const s=await api('sync/status');
    setContext(s,c);
    const staged=join(c.staged,item=>change(item,true));
    const working=join(c.modified,item=>change(item))+join(c.untracked,f=>change(f,false,true));
    const next=c.plan&&!c.plan.paused?eligible():[];
    const canChoose=!staged&&c.plan&&!c.plan.paused&&c.plan.files.length;
    const count=c.staged.length||next.length;
    const basic=actions(staged||canChoose?btn('svc-batch','Review commit · '+count,'primary','', '',!count):'',
      (staged||canChoose)&&s.remote&&!muted()?btn('svc-next','Commit & review push','','push','',!count):'',
      c.workState&&s.hasCommits&&(working||staged)?btn('svc-decision','Stash all','','all'):'',
      s.hasCommits&&s.remote&&!muted()?btn('svc-preview','Push existing commits','link','push'):'');
    const bulk=canChoose?actions(btn('svc-mark','Select all','link','all'),btn('svc-mark','Clear','link','none'),
      ...['stage','leave','ignore','stash'].map(op=>btn('svc-decision',op[0].toUpperCase()+op.slice(1)+' selected','',op)))+
      fold('All bulk actions',actions(...[['Ignore extensions','extension'],['Ignore folders','folder'],['Stop tracking','untrack'],['Discard with backup','discard']].map(([label,op])=>btn('svc-decision',label,'',op)))):'';
    const attention=c.plan?.excluded?.map(x=>row(x.file,x.reason)).join('')||'';
    const reviewFiles=fold('Review files · '+count+(staged?' staged':' selected'),
      small(staged?'Only staged versions are included. Unstage to edit the selection. Stage a working file to add it.':
       'Checked files go into this commit. Uncheck to leave edits for later.')+bulk+
      (staged?'<h3>Staged</h3>'+staged:'')+(working?'<h3>Working files</h3>'+working:'')+attention).replace('<summary>','<summary data-file-summary>');
    const changes=card('Changes',(working||staged?
      '<small id="counts">'+(staged?count+' staged · working edits stay here':count+' to commit · '+((c.plan?.files.length||0)-count)+' left for later')+'</small>'+
      (c.plan?.paused?hint('Git operation in progress. Resolve conflicts and use Continue in Sync.',true):basic)+reviewFiles:small('Working copy is clean.'))+
      (c.workError||c.reviewError?hint(c.workError||c.reviewError,true):'')+
      (c.reports?fold('File integrity review',c.reports.map((r,i)=>row(i?'Staged':'Working files',FileReview.summary(r),btn('svc-integrity','Review','link',i))).join('')):'')+
      fold('All Git actions',actions(ctx.reviewPaths?btn('svc-ignored','Review ignored files'):'',c.staged.length&&s.hasCommits&&ctx.reviewPaths?btn('svc-amend','Amend last commit'):'',btn('profiles','GitHub account'),btn('svc-identity','Commit identity'),more('serverGit','Advanced Git'),btn('workbench','Recovery','','recovery'))));
    const log=await api('git/log?n=100&full=1').catch(()=>null);
    const past=log?.commits?.map((item,i)=>'<article data-commit>'+history([item])+
      (/^[a-f0-9]{40,64}$/.test(item.hash)?actions(btn('compareCommit','Compare / restore','link',item.hash),
        btn('svc-history','Revert changes','link','revert|'+item.hash),i?'':btn('svc-history','Undo last commit','link','undo|'+item.hash)):'')+'</article>').join('');
    return serverSummary(c,s)+gitSections(changes,
      (ctx.reviewPaths?actions(btn('svc-pick','Apply commit from another branch')):'')+(past||small(log?'No commits yet.':'History unavailable.'))+actions(more('serverGit','Full history')),
      row(s.branch,'Current branch',button('branches','Switch or track'))+actions(btn('svc-branch','New branch')),
      stashList(s),more('serverGit','Advanced Git'));
  }
  async function decide(arg){
    const pos=arg.indexOf('|'),op=pos===-1?arg:arg.slice(0,pos),single=pos<0?'':arg.slice(pos+1),c=reviewState;
    const restore=op==='restoreStash',all=op==='all';
    const files=restore?[]:[...new Set(single?[single]:all?[...c.staged,...c.modified].map(x=>x.file).concat(c.untracked):selectedFiles())];
    if(!restore&&!files.length)throw Error('Select at least one file.');
    if(['leave','include'].includes(op)){
      const skip=left();
      if(op==='leave'&&c.staged.some(x=>files.includes(x.file)))throw Error('Unstage selected paths before marking them Leave.');
      for(const f of files)if(op==='include'||single&&skip.has(f))skip.delete(f);else skip.add(f);
      save(leaveKey(),[...skip]);return reload();
    }
    if(!c.workState)throw Error(c.workError||'Update the server or refresh Git to review these files.');
    const title=({folder:'Ignore entire parent folders',extension:'Ignore extensions everywhere',ignore:'Add to .gitignore',discard:'Discard with backup',stash:'Stash changes',all:'Stash all changes',restoreStash:'Restore edits and index from stash',untrack:'Stage removal, keep files and ignore',stage:'Stage',unstage:'Unstage'})[op];
    let preview='';
    if(restore){
      const review=await post('git/file-decision',{decision:'previewStash',state:c.workState,paths:[],stash:single});
      preview=row(single,'The recovery stash stays available.')+
        review.paths.map(x=>row(x.path,x.untracked?'New file':x.staged?'Includes staged changes':'Working change')).join('');
    }
    prompt(title+'?',small(path())+(restore?preview:files.map(f=>row(f)).join('')),
      title,async()=>{
        const data=await post('git/file-decision',{decision:all?'stash':op,state:c.workState,paths:files,stash:restore?single:''});
        await finish(data.output||'Updated files.');
      });
  }
  async function startCommit(next=''){
    const c=reviewState;
    if(!c||c.plan?.paused)throw Error('Review your changes in Git first.');
    if(c.staged.length)return commit(next);
    const files=eligible();
    if(!files.length||!c.plan.token)throw Error('Select files in Git first.');
    return commit(next,files);
  }
  async function diff(file, staged) {
    const result = await api('git/diff?file=' + encodeURIComponent(file) + '&staged=' + (staged ? '1' : '0'));
    const lines = join(result.diff.split('\n'), line => {
      const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '';
      return '<div class="' + cls + '">' + E(line) + '</div>';
    });
    dialog(staged ? 'Staged changes' : 'Working changes', row(file,path()) +
      (result.diff ? '<div class="diff">' + lines + '</div>' : hint('No diff available.')));
  }
  async function commit(next='',files=null,amend=false) {
    const before = await api('git/changes?review=1');
    if (!before.commitReview) throw new Error('Unable to verify the Git index. Refresh Git.');
    const s = await api('sync/status');
    if (!s.name || !s.email) return identity(s);
    if(before.branch!==reviewState.branch||before.commitReview!==reviewState.commitReview||
      (files&&(before.staged.length||before.plan?.token!==reviewState.plan.token)))throw Error('The review changed. Refresh Git.');
    if (!files&&!before.staged.length) throw new Error('Stage files before committing.');
    const rows=files?files.map(file=>({file})):before.staged;
    const expected=files?before.plan.token:before.commitReview;
    prompt((amend?'Amend on ':'Commit on ') + before.branch, (amend?hint('This rewrites the last commit. Use only for unpublished work. A recovery branch will be saved.',true):'')+row(path(),author(s),server()) + row('GitHub',s.connectionLabel||s.preferredLabel||'No saved connection') +
      '<details><summary>'+rows.length+(files?' selected files':' staged files')+'</summary>'+join(rows,item => row(item.file,files?'Included':item.add == null ? 'Binary' : '+' + item.add + '  −' + item.del))+'</details>' +
      field('svc-message','Commit message'), amend?'Amend last commit':next==='safe'?'Commit & review rebase':next?'Commit & review '+next:files?'Stage & commit '+files.length:'Commit staged files', async () => {
        const message = required('svc-message','a commit message');
        if (message.length > 500) throw new Error('Keep the message to 500 characters.');
        let token=before.commitReview;
        if(files){
          // Older services ignore paths on stage-reviewed. Use the older checked decision endpoint for subsets.
          const result=ctx.reviewPaths||files.length===before.plan.files.length?
            await post('git/stage-reviewed',{token:expected,paths:files}):
            await post('git/file-decision',{decision:'stage',state:before.workState,paths:files});
          token=result.commitReview;
          await reload();
        }
        const now = await api('git/changes?review=1');
        const exact=(items)=>JSON.stringify([...items].sort());
        if (now.branch !== before.branch || !now.commitReview || (token&&now.commitReview!==token) ||
            exact(now.staged.map(x=>x.file))!==exact(rows.map(x=>x.file)))
          throw new Error('The branch or staged changes have moved. Review the commit again.');
        if(now.reviewError)throw Error(now.reviewError);
        const report=now.reports?.[1];
        const approval=FileReview.needs(report)?await review(report,'Commit'):'';
        if(approval===false)return false;
        const result=await post('git/commit',{message,amend,commitReview:now.commitReview,integrityConfirm:approval});
        clearDraft();await finish('Committed on ' + before.branch+(result.recovery?' · saved '+result.recovery:''));
        if(next){await navigate('sync');return preview(next);}
        await afterCommit();
      });
  }
  function identity(s) {
    prompt('Commit identity', hint('Applies to this server repository only. ' + path()) +
      field('svc-name','Name',s.name || '') + field('svc-email','Email',s.email || '','email'),
      'Save identity', async () => {
        await post('sync/identity',{name:required('svc-name','a name'),email:required('svc-email','an email address'),scope:'repo'});
        await finish('Saved the commit identity.');
      });
  }
  async function branches() {
    const refs = await api('sync/branches');
    const branch = (name,remote) => row(name, remote ? 'Remote' : 'Local',
      !remote && name === refs.current ? badge('Current') :
      btn(remote ? 'svc-track' : 'svc-switch',remote ? 'Track' : 'Switch','',name));
    dialog('Branches', row(path(),refs.current,server()) +
      join(refs.local,name => branch(name,false)) + join(refs.remote,name => branch(name,true)),
      button('branch','New branch'));
  }
  function switchBranch(name,remoteRef) {
    prompt('Switch branch?', row(name,path(),server()) +
      hint(remoteRef ? 'Create a tracking branch and check it out.' : 'Check out this branch in your working folder.'),
      'Switch', async () => {
        await post('sync/switch',{branch:name,remoteRef});
        await finish('Switched branches.');
      });
  }

  async function sync(){
    if(!path())return empty('Sync');
    const s=await api('sync/status');
    if(!s.repo)return empty('Sync');
    const c=reviewState=await api('git/changes?review=1');
    setContext(s,c);
    return serverSummary(c,s)+syncView({...s,pending:c.reviewCount??c.staged.length+c.modified.length+c.untracked.length},
      row('Commit author',author(s),btn('svc-identity','Edit'))+
      (s.identityMismatch?hint('The commit identity differs from the selected account.',true):''),stashList(s));
  }
  async function preview(method,publishAs=''){
    if(method==='publish'&&!publishAs){
      return prompt('Push commits to another branch',field('publishAs','Destination branch')+small('Keeps the current upstream. Only fast-forward updates are allowed.'),'Review',()=>preview('publish',required('publishAs','a branch')));
    }
    const pushing=['push','publish'].includes(method);
    const operation=pushing?'push':method==='populate'?'populate':'pull';
    const request={operation,mode:['safe','park','merge','replace'].includes(method)?method:'ff',publishAs};
    const {preview:p,report}=await post('sync/preview',request);
    if(!p||p.operation!==operation||p.repo!==path()||request.mode!==p.mode||(publishAs&&p.branch!==publishAs))throw Error('Check the server version and review again.');
    const n=pushing?p.ahead:p.behind;
    const title=({safe:'Safe rebase',park:'Stash & pull',replace:'Replace local',merge:'Merge'})[method]||(pushing?'Push':'Pull');
    const review=row(p.repo,p.local,server())+row(p.remote+'/'+p.branch,p.url)+row('Connection',p.connection||'Git credentials')+row('Commits',count(p))+
      (method==='safe'?hint('Replay only unpublished commits. IDs may change. Pending edits are saved and reapplied with staging. Overlapping edits can need manual resolution.',true):'')+
      (method==='replace'?hint('Back up local history, stash pending work and replace this branch. Check all outgoing work first.',true)+field('confirmBranch','Type '+p.local+' to confirm'):'')+
      (p.dirty?hint(pushing?'Only committed history is sent. Staged and pending edits stay here.':method==='safe'?'A recovery stash will be retained.':'Edits stay in a recovery stash.'):'');
    if(!n&&method!=='replace')return dialog(title,review+hint('No commits to transfer.'));
    prompt(title+'?',review,title,async()=>{
      const confirmBranch=method==='replace'?value('confirmBranch'):'';
      if(method==='replace'&&confirmBranch!==p.local)throw Error('Confirm the exact local branch.');
      const approval=pushing&&FileReview.needs(report)?await FileReview.open(report,body=>post('git/integrity',body),
        {gate:'Push',repo:path(),valid:()=>p.repo===path()}):'';
      if(approval===false)return false;
      try{
        const submit=()=>post('sync/apply',{...request,preview:p,integrityConfirm:approval,confirmBranch});
        if(pushing)return backgroundSync(submit,false);
        const result=await submit();
        await finish(title+' completed.'+(result.backup?' Backup · '+result.backup:''));
      }catch(e){close();await reload();throw e;}
    });
  }
  async function ignoredReview(filter=''){
    const {files,total}=await post('git/ignored-review',{filter});
    prompt('Ignored files',small('Protected files stay excluded. Showing '+files.length+' of '+total+'. Filtering resets this selection.')+
      field('ignoredQuery','Filter paths',filter)+btn('svc-filterIgnored','Filter')+
      files.map(f=>'<label class="check"><input type="checkbox" data-force-file="'+E(f)+'">'+E(f)+'</label>').join(''),
      'Review override',async()=>{
        const paths=[...document.querySelectorAll('#modal [data-force-file]:checked')].map(x=>x.dataset.forceFile);
        if(!paths.length)throw Error('Select ignored files first.');
        const plan=await post('git/ignored-review',{paths});
        if(!plan.token)throw Error('Review unavailable.');
        prompt('Override ignore rules?',hint('The selected files will be staged alongside any existing staged files. Check for credentials and private data.',true)+paths.map(f=>row(f)).join(''),
          'Confirm and stage',async()=>{
            await post('git/ignored-review',{paths,confirm:plan.token});await finish('Review the staged files before committing.');
          });
      });
  }
  async function historyChange(operation,hash){
    const c=reviewState;
    if(!/^[a-f0-9]{40,64}$/.test(hash))throw Error('Use the full commit ID.');
    const request={operation,hash,commitReview:c.commitReview};
    const {preview}=await post('git/history-action',request);
    if(!preview||preview.operation!==operation||preview.hash!==hash)throw Error('Refresh the history.');
    const undo=operation==='undo';
    const title=undo?'Undo last commit':operation==='revert'?'Stage inverse changes':'Stage commit changes';
    prompt(title+'?',row(c.branch,hash)+hint(undo?'Only for unpublished work. Save a recovery branch, move HEAD back and keep the changes staged.':
      'Applies the patch to the working tree and index. You can review and commit it with your own author and message.')+
      preview.paths.map(f=>row(f)).join(''),title,async()=>{
        const result=await post('git/history-action',{...request,preview});
        close();await navigate('git');
        notify(result.output);
      });
  }
  async function action(act,arg) {
    if (act === 'svc-confirm') {
      const task = pending;
      if (!task || task.key !== arg || task.source !== source())
        throw new Error('Selection changed. Review this action again.');
      pending = null;
      try {
        const result=await task.submit();
        if(result===false && !pending && task.source===source())pending=task;
        return result;
      }
      catch (error) {
        if (!pending && task.source === source()) pending = task;
        throw error;
      }
    }
    pending = null;
    switch (act) {
      case 'svc-hunks':{
        const file=arg;
        const {hunks,token}=await post('git/hunks',{file});
        prompt('Stage selected sections',small(file)+hunks.map((h,i)=>
          '<label class="check"><input type="checkbox" data-hunk="'+i+'">Section '+(i+1)+'</label><pre>'+E(h)+'</pre>').join(''),
          'Stage selected',async()=>{
            const selected=[...document.querySelectorAll('#modal [data-hunk]:checked')].map(x=>Number(x.dataset.hunk));
            if(!selected.length)throw Error('Select at least one section.');
            await post('git/hunks',{file,selected,token});await finish('Selected sections staged.');
          });
      }
      case 'svc-ignored':return ignoredReview();
      case 'svc-filterIgnored':return ignoredReview(value('ignoredQuery'));
      case 'svc-amend':return commit('',null,true);
      case 'svc-history':return historyChange(...arg.split('|'));
      case 'svc-pick':return prompt('Cherry-pick as staged changes',field('svc-hash','Full commit ID')+
        small('Use a commit with one parent in this repository. Only clean patches can be staged.'),'Review patch',()=>historyChange('cherry-pick',required('svc-hash','commit ID')));
      case 'svc-batch':return startCommit();
      case 'svc-next':return startCommit(arg);
      case 'svc-decision':return decide(arg);
      case 'svc-toggle':{
        const el=[...document.querySelectorAll('#page [data-work-file]')].find(e=>e.dataset.workFile===arg);
        if(el)el.checked=!el.checked;
        return selectReview();
      }
      case 'svc-mark':document.querySelectorAll('#page [data-work-file]').forEach(x=>x.checked=arg==='all');return selectReview();
      case 'svc-operation':
        if(!['abort','continue'].includes(arg)||!confirm(arg+' the current operation on '+path()+'?'))return;
        await post('sync/'+arg);return finish('Check the resulting branch and any pending recovery stashes.');
      case 'svc-fileHistory':{
        const r=await api('git/log?n=50&path='+encodeURIComponent(arg));
        return dialog(arg,history(r.commits)||hint('No previous commits.'));
      }
      case 'svc-new': return init();
      case 'svc-existing': return init(true);
      case 'svc-disconnect':{
        const s=await api('sync/status');
        if(!s.remote||s.operation)throw Error('Review the current destination and any active Git operation.');
        return prompt('Disconnect Git remote?',row(s.remote,s.url)+hint('Remove this remote and its remote-tracking refs. Local files, local branches and GitHub are retained.',true),
          'Disconnect',async()=>{
            await post('sync/disconnect',{name:s.remote,url:s.url});
            await finish('Remote disconnected.');
          });
      }
      case 'svc-createRemote':{
        const profiles=(await post('sync/connection-list')).connections.filter(c=>c.method==='https'&&c.hasToken&&c.host?.toLowerCase()==='github.com');
        if(!profiles.length)return dialog('Create on GitHub',hint('Add an HTTPS GitHub account with repository creation access.'),btn('profiles','GitHub accounts'));
        const list='<label class="field">GitHub account<select id="svc-owner">'+profiles.map(p=>'<option value="'+E(p.id)+'">'+E(p.label+' · '+p.username)+'</option>').join('')+'</select></label>';
        return prompt('Create on GitHub',list+field('svc-repository','Owner / repository')+small('Creates an empty private repository. Connect the working copy afterwards.'),'Review',async()=>{
          const slug=required('svc-repository','owner/repository');
          if(!/^[\w.-]+\/[\w.-]+$/.test(slug))throw Error('Enter owner/repository.');
          const [owner,repo]=slug.split('/');
          const request={connectionId:Number(value('svc-owner')),owner,repo,private:true};
          const r=await post('sync/github-create',request);
          if(!r.confirmation)throw Error('No GitHub confirmation received.');
          prompt('Create private repository?',row(slug,'Signed in as '+r.confirmation.login),'Create on GitHub',async()=>{
            const response=await post('sync/github-create',{...request,confirmation:r.confirmation});
            await finish('Created '+response.repository+'. Connect it in Sync.');
          });
        });
      }
      case 'svc-clone': return github(true,false,arg?Number(arg):null);
      case 'svc-account': return github(false,true);
      case 'svc-setup': return github(false);
      case 'svc-advanced': close(); return advanced(arg);
      case 'svc-identity': return identity(await api('sync/status'));
      case 'svc-branches': return branches();
      case 'svc-switch': return switchBranch(arg,false);
      case 'svc-track': return switchBranch(arg,true);
      case 'svc-branch':
        return prompt('Create a branch',row(path(),'Create and switch from the current branch.',server()) +
          field('svc-branch','New branch name'),'Create and switch', async () => {
            await post('sync/create',{name:required('svc-branch','a branch name')});
            await finish('Created and switched to the new branch.');
          });
      case 'svc-stage':
      case 'svc-unstage':
        await post('git/' + act.slice(4),{file:arg});
        return reload();
      case 'svc-diff':
      case 'svc-staged-diff': return diff(arg,act === 'svc-staged-diff');
      case 'svc-integrity': {
        const d=await api('git/changes?review=1');
        if(!d.reports)throw Error(d.reviewError||'Update the server for file review.');
        return review(d.reports[Number(arg)||0]);
      }
      case 'svc-commit': return commit();
      case 'svc-fetch':
        await post('sync/fetch');
        return finish('Fetched the latest remote branches.');
      case 'svc-preview': return preview(arg);
      case 'svc-incoming':
      case 'svc-outgoing': {
        const result = await api('sync/' + act.slice(4));
        return dialog(act === 'svc-incoming' ? 'Incoming commits' : 'Outgoing commits',
          history(result.commits) || hint('No commits to compare.'));
      }
    }
  }
  return {git,sync,action,selectReview};
};
