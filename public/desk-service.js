/* Shared workspace views for the selected Layaider server. */
'use strict';
window.ServiceDesk = ({afterCommit,api,E,btn,card,row,actions,hint,badge,field,dialog,close,value,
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

  function change(item, staged = false, untracked = false) {
    const file = untracked ? item : item.file;
    const summary = untracked ? 'New file' : item.add == null ? 'Binary' : '+' + item.add + '  −' + item.del;
    const diff = untracked ? '' : btn(staged ? 'svc-staged-diff' : 'svc-diff','Diff','link',file);
    return row(file,summary,actions(diff,
      btn(staged ? 'svc-unstage' : 'svc-stage',staged ? 'Unstage' : 'Stage','',file)));
  }
  function review(report,gate=''){
    const id=source();
    return FileReview.open(report,body=>post('git/integrity',body),
      {repo:path(),gate,valid:()=>source()===id,changed:()=>{if(id===source())reload();}});
  }
  async function git() {
    if (!path()) return empty('Git');
    const changes = await api('git/changes?review=1');
    if (!changes.repo) return empty('Git');
    const log = await api('git/log?n=8');
    const staged = join(changes.staged, item => change(item,true));
    const working = join(changes.modified,item => change(item)) +
      join(changes.untracked,file => change(file,false,true));
    return head('Git',path(),server()) +
      card(changes.branch, hint(count(changes)) + actions(btn('svc-branches','Branches'),
        btn('profiles','GitHub account'),btn('svc-identity','Commit identity'),more('serverGit','Git tools'))) +
      '<div class="grid"><div class="stack">' +
      (changes.reports?card('File integrity review',changes.reports.map((r,i)=>
        row(i?'Staged for commit':'Working files',FileReview.summary(r),btn('svc-integrity','Review','link',i))).join('')):
        changes.reviewError?hint(changes.reviewError,true):'')+
      card('Changes', (changes.plan?.files.length&&!staged&&!changes.plan.paused?
        hint('New files follow the current .gitignore. Tracked changes and deletions are included.')+actions(button('batch','Stage '+changes.plan.files.length+' files',changes.plan.token)):'')+
        (changes.plan?.excluded.length?hint(changes.plan.excluded.length+' excluded from quick staging.',true):'')+
        (working?'<details><summary>Review individual files</summary>'+working+'</details>':hint('No unstaged changes.')),badge(changes.modified.length + changes.untracked.length)) +
      card('Staged',staged ? '<details><summary>Review staged files</summary>'+staged+'</details>' + actions(button('commit','Review commit')) : hint('Stage a file to include it in the next commit.'),
        badge(changes.staged.length)) + '</div>' +
      card('Recent commits',history(log.commits) || hint('No commits yet.')) + '</div>';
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
  async function commit() {
    const before = await api('git/changes?review=1');
    if (!before.commitReview) throw new Error('Unable to verify the Git index. Refresh Git.');
    const s = await api('sync/status');
    if (!s.name || !s.email) return identity(s);
    if (!before.staged.length) throw new Error('Stage files before committing.');
    prompt('Commit on ' + before.branch, row(path(),author(s),server()) + row('GitHub',s.connectionLabel||s.preferredLabel||'No saved connection') +
      '<details><summary>'+before.staged.length+' staged files</summary>'+join(before.staged,item => row(item.file,item.add == null ? 'Binary' : '+' + item.add + '  −' + item.del))+'</details>' +
      field('svc-message','Commit message'), 'Commit staged files', async () => {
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
        await finish('Committed on ' + before.branch);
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

  async function sync() {
    if (!path()) return empty('Sync');
    const s = await api('sync/status');
    if (!s.repo) return empty('Sync');
    const setup = actions(btn('svc-account','Choose GitHub account'),btn('svc-setup',s.remote ? 'Set up GitHub' : 'Connect GitHub',s.remote ? '' : 'primary'),
      btn('svc-clone','Clone GitHub'),more('serverSync','Sync tools'));
    const destination = s.remote ? row(s.remote, s.url || '', badge(s.state,'server')) +
      row(s.branch, s.tracking || s.targetBranch || 'No upstream') +
      row('Server connection', s.connectionLabel || (s.target?.anonymous ? 'Public access · read only' : 'Git credentials')) :
      row('Account for setup',s.preferredLabel || (s.preferredId!=null?'Connection removed':'Choose a saved account first')) +
      hint('Connect an existing GitHub repository, including an empty one.');
    const identityCard = card('Commit identity',row(author(s),'Server repository',btn('svc-identity','Edit')) +
      (s.identityMismatch ? hint('This identity differs from the selected connection.',true) : ''));
    let exchange = '';
    if (s.remote) {
      const blocked = s.conflict || s.unrelated;
      const status = s.conflict ? 'Resolve the current Git operation before syncing.' :
        s.unrelated ? 'Histories are unrelated. Clone into a new folder and review your changes there.' :
        !s.hasCommits ? 'Pull the first commit from GitHub, or commit server files first if GitHub is empty.' :
        !s.tracking ? 'No tracked commits yet. Fetch to check the remote or review a first push.' : count(s);
      exchange = card('Updates', hint(status, blocked) + actions(btn('svc-fetch','Fetch'),
        blocked ? '' : button('preview', s.hasCommits ? 'Review pull' : 'Pull into empty repo',s.hasCommits ? 'pull' : 'populate'),
        !blocked && s.hasCommits ? btn('svc-preview','Review push','','push') : '') +
        (s.tracking && (s.ahead || s.behind) ? actions(
          s.behind ? btn('svc-incoming','Incoming commits','link') : '',
          s.ahead ? btn('svc-outgoing','Outgoing commits','link') : '') : ''));
    }
    return head('Sync',path(),server()) + '<div class="grid">' +
      card('Destination', destination + setup) + '<div class="stack">' + exchange + identityCard + '</div></div>';
  }
  async function preview(operation) {
    if (!['pull','populate','push'].includes(operation)) throw new Error('Choose pull or push.');
    const request = {operation,mode:'ff'};
    const {preview:p,report} = await post('sync/preview',request);
    if (!p || p.operation !== operation || p.repo !== path()) throw new Error('Refresh the server and review again.');
    const pushing = operation === 'push';
    const n = pushing ? p.ahead : p.behind;
    const title = pushing ? 'Push' : 'Pull';
    const review = row(p.repo,p.local,server()) +
      row(p.remote + '/' + p.branch,p.url) + row('Connection',p.connection || 'Git credentials') +
      row('Commits',count(p)) +
      (p.dirty ? hint('Uncommitted files stay on the server. Only commits will be pushed.',true) : '');
    if (!n) return dialog(title + ' review',review + hint('No commits to transfer.'));
    const label = title + ' ' + n + (n === 1 ? ' commit' : ' commits');
    prompt(label + '?',review,label,async () => {
      const approval=pushing&&FileReview.needs(report)?await FileReview.open(report,body=>post('git/integrity',body),
        {gate:'Push',repo:path(),valid:()=>p.repo===path()}):'';
      if(approval===false)return false;
      await post('sync/apply',{...request,preview:p,integrityConfirm:approval});
      await finish(title + ' completed.');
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
      case 'svc-batch':
        await post('git/stage-reviewed',{token:arg});
        await reload();
        return commit();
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
