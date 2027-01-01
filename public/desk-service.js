/* Shared workspace views for the selected Layaider server. */
'use strict';
window.ServiceDesk = ({quickCheck,backgroundSync,clearDraft,fold,copyStatus,load,save,small,afterCommit,api,E,btn,card,row,actions,hint,badge,field,dialog,close,value,
                       notify,reload,head,select,advanced,ctx,navigate}) => {
  const source = () => JSON.stringify([ctx.port, ctx.boot, ctx.active]);
  const more = (key='serverRepos',label='Server repositories') => btn('svc-advanced',label,'link',key);
  const server = () => badge('Server', 'server');
  const button = (name, label, arg = '') => btn('svc-' + name, label, 'primary', arg);
  const path = () => ctx.active || '';
  const post = (route, body = {}) => api(route, {...body, expectedRepo:path()});
  const required = (id, label) => {
    const text = value(id).trim();
    if (!text) throw new Error('Enter ' + label + '.');
    return text;
  };
  const author = s => [s.name,s.email].filter(Boolean).join(' · ') || 'Identity unset';
  const count = s => s.ahead == null ? 'No upstream comparison' : s.ahead + ' ahead · ' + s.behind + ' behind';
  const join = (rows, render) => rows.map(render).join('');
  const history = commits => join(commits, c =>
    '<div class="history"><code>' + E(c.hash) + '</code><p>' + E(c.subject) +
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
  function init() {
    prompt('New server repository', field('svc-path','Server folder','','text','my-project') +
      hint('Enter a name or a full server path. An existing folder keeps its files.'),
      'Review', () => {
        const folder = required('svc-path','a repository folder');
        if (folder.split(/[\\/]/).some(p => p === '..' || p.toLowerCase() === '.git') || folder === '.')
          throw new Error('Choose a project folder outside Git metadata.');
        prompt('Initialize Git on the server?', row(folder, 'Create or open this repository on the server.',server()),
          'Initialize and open', async () => opened(await post('repo/init',{path:folder})));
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
  const eligible=()=>reviewState.plan.files.filter(f=>!left().has(f));
  function serverSummary(c,s){
    return copyStatus({branch:s.branch||c.branch,account:s.connectionLabel||s.preferredLabel,author:author(s),
      pending:new Set([...c.staged,...c.modified].map(x=>x.file).concat(c.untracked)).size,staged:c.staged.length,
      stashes:s.stashes?.length||0,ahead:s.ahead,behind:s.behind,remote:s.url,issue:s.operation});
  }
  function change(item,staged=false,untracked=false){
    const f=untracked?item:item.file;
    const summary=untracked?'New file':item.add==null?'Binary':'+'+item.add+' · −'+item.del;
    const later=!staged&&left().has(f),detail=(label,op)=>btn('svc-decision',label,'link',op+'|'+f);
    return '<div class="la-change"><label class="check"><input type="checkbox" data-work-file="'+E(f)+'"><span><b>'+E(f)+'</b>'+
      small(summary+(later?' · Left for later':staged?' · Staged':''))+'</span></label>'+
      actions(untracked?'':btn(staged?'svc-staged-diff':'svc-diff','Compare','link',f),
        btn(staged?'svc-unstage':'svc-stage',staged?'Unstage':'Stage','',f),
        !staged?detail(later?'Include again':'Leave','leave'):'',
        untracked?detail('Ignore','ignore'):'')+
      fold('All file options',actions(detail('Stash','stash'),detail('Discard with backup','discard'),
        untracked?detail('Ignore extension','extension')+detail('Ignore folder','folder'):detail('Stop tracking','untrack'),
        btn('svc-fileHistory','History','link',f),btn('serverCompare','Compare & restore','link',f)))+ '</div>';
  }
  function stashList(s){
    return fold('Stashes · '+(s.stashes?.length||0),(s.stashes||[]).map(x=>row(x.title,x.id.slice(0,10),btn('svc-decision','Restore with staging','link','restoreStash|'+x.id))).join('')||
      small('Stash a selection or use Safe rebase to protect pending work.'));
  }
  async function git(){
    if(!path())return empty('Git');
    const c=reviewState=await api('git/changes?review=1');
    if(!c.repo)return empty('Git');
    const s=await api('sync/status'),log=await api('git/log?n=8');
    const staged=join(c.staged,item=>change(item,true));
    const working=join(c.modified,item=>change(item))+join(c.untracked,f=>change(f,false,true));
    const next=c.plan&&!c.plan.paused?eligible():[];
    const basic=actions(staged?button('commit','Review staged commit'):next.length?button('batch','Review commit · '+next.length,c.plan.token):'',
      staged||next.length?btn('svc-next','Commit & push','','push'):'',
      c.workState&&s.hasCommits&&(working||staged)?btn('svc-decision','Stash all','','all'):'',
      s.hasCommits&&s.remote?btn('svc-preview','Push existing commits','link','push'):'');
    const bulk=actions(btn('svc-mark','Select all','link','all'),btn('svc-mark','Clear','link','none'),
      ...['stage','unstage','leave','ignore','stash'].map(op=>btn('svc-decision',op[0].toUpperCase()+op.slice(1),'',op)));
    return head('Git',path(),server())+serverSummary(c,s)+
      card('Changes',small(staged?'Only staged changes will be committed. Unstage a file to leave it for later.':'Eligible working files are selected for review unless marked Leave.')+basic+
        (c.workError?hint(c.workError,true):'')+
        (c.plan?.excluded.length?hint(c.plan.excluded.length+' files require individual review.',true):'')+
        (working||staged?fold('Review files · '+c.staged.length+' staged · '+(c.modified.length+c.untracked.length)+' pending',bulk+
          fold('All bulk actions',actions(...[['Include again','include'],['Ignore extensions','extension'],['Ignore folders','folder'],['Stop tracking','untrack'],['Discard with backup','discard']].map(([title,op])=>btn('svc-decision',title,'',op))))+
          (staged?'<h3>Staged</h3>'+staged:'')+(working?'<h3>Working files</h3>'+working:'')):hint('Clean working copy.'))+
        (c.reports?fold('File integrity review',c.reports.map((r,i)=>row(i?'Staged':'Working files',FileReview.summary(r),btn('svc-integrity','Review','link',i))).join('')):c.reviewError?hint(c.reviewError,true):'')+
        stashList(s)+fold('Branches & identity',actions(btn('svc-branches','Branches'),btn('profiles','GitHub account'),btn('svc-identity','Commit identity'))+
          fold('All Git options',actions(more('serverGit','Advanced Git'),btn('workbench','Recovery','','recovery')))))+
      fold('Recent commits',history(log.commits)||small('No commits yet.'));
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
    if(!c.staged.length){
      if(!c.plan||!eligible().length||c.plan.paused)throw Error('Select files in Git first.');
      const files=eligible();
      if(files.length===c.plan.files.length)await post('git/stage-reviewed',{token:c.plan.token});
      else await post('git/file-decision',{decision:'stage',state:c.workState,paths:files});
      await reload();
    }
    await commit(next);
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
  async function commit(next='') {
    const before = await api('git/changes?review=1');
    if (!before.commitReview) throw new Error('Unable to verify the Git index. Refresh Git.');
    const s = await api('sync/status');
    if (!s.name || !s.email) return identity(s);
    if (!before.staged.length) throw new Error('Stage files before committing.');
    prompt('Commit on ' + before.branch, row(path(),author(s),server()) + row('GitHub',s.connectionLabel||s.preferredLabel||'No saved connection') +
      '<details><summary>'+before.staged.length+' staged files</summary>'+join(before.staged,item => row(item.file,item.add == null ? 'Binary' : '+' + item.add + '  −' + item.del))+'</details>' +
      field('svc-message','Commit message'), next==='safe'?'Commit & review rebase':next?'Commit & review '+next:'Commit staged files', async () => {
        const message = required('svc-message','a commit message');
        if (message.length > 500) throw new Error('Keep the message to 500 characters.');
        const now = await api('git/changes?review=1');
        if (now.branch !== before.branch || JSON.stringify(now.staged) !== JSON.stringify(before.staged))
          throw new Error('The branch or staged changes have moved. Review the commit again.');
        if(now.reviewError)throw Error(now.reviewError);
        const report=now.reports?.[1];
        const approval=FileReview.needs(report)?await review(report,'Commit'):'';
        if(approval===false)return false;
        await post('git/commit',{message,commitReview:before.commitReview,integrityConfirm:approval});
        clearDraft();await finish('Committed on ' + before.branch);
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
    const blocked=s.conflict||s.unrelated||s.operation;
    const setup=actions(btn('profiles','Choose account'),btn('svc-setup',s.remote?'Review GitHub setup':'Connect GitHub'),btn('svc-clone','Clone'));
    const controls=s.remote?actions(btn('svc-fetch','Fetch'),blocked?'':button('preview',s.hasCommits?'Pull':'Pull into empty repo',s.hasCommits?'pull':'populate'),
      !blocked&&s.hasCommits?btn('svc-preview','Push commits','','push'):''):'';
    const syncOptions=s.remote&&s.hasCommits&&!blocked?actions(btn('svc-preview','Safe rebase','','safe'),btn('svc-preview','Stash & pull','','park'),
      btn('svc-next','Commit & pull with rebase','','safe'),btn('svc-next','Commit & push','','push'),
      btn('svc-incoming','Incoming','link'),btn('svc-outgoing','Outgoing','link')):'';
    return head('Sync',path(),server())+serverSummary(c,s)+
      card(s.remote||'Choose a destination',row(s.url||'Connect an existing or empty GitHub repository',s.tracking||s.targetBranch||'No upstream',badge(s.state,'server'))+
        (s.operation?hint('Resolve and stage conflicts in Git. Recovery stashes stay available.',true)+actions(btn('svc-operation','Continue','','continue'),btn('svc-operation','Abort','','abort')):
        blocked?hint('Review conflicts or unrelated history before continuing.',true):'')+
        controls+quickCheck()+small('Push sends commits only. Pending changes stay in this checkout.')+
        fold('More sync options',syncOptions+setup+fold('All sync options',
          actions(s.remote&&s.hasCommits&&!blocked?btn('svc-preview','Merge','','merge')+btn('svc-preview','Push to branch','','publish')+btn('svc-preview','Replace local with remote','','replace'):'',
            btn('svc-branches','Branches'),more('serverSync','Advanced Sync'))+
          small('Safe rebase saves pending work and restores staging. Stash & pull leaves edits in the stash. Replace creates a backup and points this branch at the remote commit.')),!s.remote)+stashList(s))+
      fold('Commit identity',row(author(s),s.connectionLabel||s.preferredLabel||'No assigned account',btn('svc-identity','Edit'))+
        (s.identityMismatch?hint('The commit identity differs from the selected connection.',true):''));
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
      case 'svc-batch':return startCommit();
      case 'svc-next':return startCommit(arg);
      case 'svc-decision':return decide(arg);
      case 'svc-mark':document.querySelectorAll('#page [data-work-file]').forEach(x=>x.checked=arg==='all');return;
      case 'svc-operation':
        if(!['abort','continue'].includes(arg)||!confirm(arg+' the current operation on '+path()+'?'))return;
        await post('sync/'+arg);return finish('Check the resulting branch and any pending recovery stashes.');
      case 'svc-fileHistory':{
        const r=await api('git/log?n=50&path='+encodeURIComponent(arg));
        return dialog(arg,history(r.commits)||hint('No previous commits.'));
      }
      case 'svc-new': return init();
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
  return {git,sync,action};
};
