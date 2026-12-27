/* Shared file review for the full dashboard and the Android workspace. */
window.FileReview = (() => {
  'use strict';
  const e = v => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const size = n => n == null ? 'Absent' : n.toLocaleString()+' B';
  const names = {working:'Working files', staged:'Staged for commit', push:'Outgoing to GitHub', phone:'Phone files'};
  const levels = {critical:'Critical',warning:'Warning',review:'Check',info:'Information'};
  const decisions = {accept:'Accepted',dismiss:'Dismissed',minified:'Minified',trusted:'Trusted rule'};
  const btn = (a,t,k='') => '<button type="button" data-ir="'+a+'" class="'+k+'">'+e(t)+'</button>';
  const active = r => r.items.filter(f=>!f.decision);
  const needs = r => r && (r.critical || active(r).length);
  function summary(r) {
    const list=active(r), informational=list.filter(f=>f.level==='info').length;
    const important=list.length-informational+r.project.length;
    return (r.critical?'Critical review required · ':'')+(important?important+' to check':r.critical?'Reviewed':'No open warnings')+
      (informational?' · '+informational+' informational':'')+
      (r.items.length>list.length?' · '+(r.items.length-list.length)+' reviewed':'');
  }
  const advice = {
    accept:'Keep this exact version. If the content changes, it will be checked again.',
    dismiss:'Hide this notice until the content changes. You can undo the decision in Review settings.',
    minified:'Remember that this compact version is intentional. Replacements are checked again.',
    folder:'Trust short or compact files directly in this folder for this repository. Serious warnings still appear.',
    type:'Trust short or compact files with this extension throughout this repository. Serious warnings still appear.',
    restore:'Replace only the working file with its last committed copy. A backup of existing bytes is saved outside the repository. Staged files stay unchanged. Stage the restored file if you want it in your next commit.',
    forget:'Remove this exception and check the matching files again.'
  };
  function open(report, request, {gate='',repo='',changed=()=>{},valid=()=>true}={}) {
    return new Promise(resolve=>{
      const box=document.createElement('dialog');
      box.className='ir-dialog';
      box.setAttribute('aria-label','File integrity review');
      box.innerHTML='<header><div><strong>File integrity review</strong><small></small></div>'+btn('cancel','Close')+'</header>'+
        '<div class="ir-body"></div><div role="status" class="ir-status"></div><footer></footer>';
      document.body.append(box);
      const body=box.querySelector('.ir-body'), foot=box.querySelector('footer'), status=box.querySelector('.ir-status');
      box.querySelector('small').textContent=names[report.scope]+' · '+repo;
      let r=report, answer=false, dirty=false, pending=false, rules=[], settings=false, filter='open';
      const base=()=>({scope:r.scope,base:r.base,target:r.target,token:r.token});
      const call=async(kind,extra={})=>{
        if(!valid())throw Error('Repository changed. Reopen the review.');
        const data=await request({...base(),kind,...extra});
        if(!valid()||!data||data.ok===false)throw Error(data?.error||'Review unavailable. Refresh Git.');
        return data;
      };
      box.addEventListener('close',()=>{box.remove();if(dirty)changed();resolve(answer);},{once:true});
      box.oncancel=ev=>{if(pending)ev.preventDefault();};
      const acknowledge=()=>gate && r.critical?'<label class="ir-check"><input type="checkbox">I reviewed the critical findings and intend to '+e(gate.toLowerCase())+' this exact version.</label>':'';
      function render() {
        const reference=r.base?'commit '+r.base.slice(0,10):'an empty repository';
        const count=active(r).length;
        const about=r.scope==='phone'?'Compare phone changes to the most recent local commit. Review choices never add files to Git.':r.scope==='push'?'This compares the outgoing snapshot with '+(r.remoteLabel||reference)+'. Local edits outside this push stay on your device.':
          r.scope==='staged'?(r.phone?'Only the selected phone files will enter this local commit.':'These are the files Git will commit. Changes made after staging are excluded.'):
          'These files are on disk. Review what you want to stage. A staged copy can differ from the file shown here.';
        let html='<p>'+e(about)+'</p><div class="ir-metrics"><div><small>Changes</small><b>'+r.checked+'</b></div>'+
          '<div><small>Previous</small><b>'+size(r.before)+'</b></div><div><small>Proposed</small><b>'+size(r.after)+'</b></div></div>'+
          '<small>'+e(r.scope==='push'?(r.remoteLabel||'Remote branch'):'Compared with '+reference)+' · '+e(summary(r))+'</small>'+
          '<details><summary>How to read this review</summary><p>Critical means possible data loss or a conflict. Warnings include removed files and reductions over 80%. Short files may be intentional. One long line often means a minified library.</p>'+
          '<p>Compare the versions, then choose whether to keep the file. Review decisions stay with this repository on the device hosting it. They never stage files or change .gitignore. Use Ignore in Git only to exclude a new file from tracking.</p>'+
          '<p>Five removals, or at least three affecting a quarter of the project, trigger a critical review. So does a 40% size drop from 4 KiB or more. A move can look like a removal.</p><p>Critical findings always need confirmation before a commit or push, even if reviewed. Cancel to change the selection.</p></details>'+
          (r.limited?'<p>'+r.limited+' binary or oversized files received size checks only.</p>':'')+
          r.project.map(t=>'<div class="ir-critical"><b>Critical</b> '+e(t)+'</div>').join('');
        if(!gate)html+='<div class="ir-tools">'+btn('refresh','Refresh')+btn('rules',settings?'Hide settings':'Review settings')+'</div>';
        if(settings)html+='<section><b>Saved decisions</b><p>Remove an exception to check that version, file type or folder again.</p>'+
          (rules.map((rule,i)=>'<div class="ir-tools"><code>'+e(rule)+'</code>'+btn('forget:'+i,'Remove')+'</div>').join('')||'<small>No saved decisions.</small>')+'</section>';
        if(r.items.length>count)html+=btn('filter',filter==='open'?'Show reviewed too ('+(r.items.length-count)+')':'Show only open findings');
        let shown=0;
        r.items.forEach((f,i)=>{
          if(f.decision && filter==='open' && !(gate&&f.level==='critical'))return;
          shown++;
          const loss=f.before&&f.after!=null?+(100*(f.after-f.before)/f.before).toFixed(1):null;
          html+='<article data-index="'+i+'" class="ir-'+f.level+'"><div class="ir-line"><strong>'+e(f.file)+'</strong><b>'+e(decisions[f.decision]||levels[f.level])+'</b></div>'+
            '<h4>'+e(f.title)+'</h4><small>'+size(f.before)+' → '+size(f.after)+(loss===null?'':' · '+(loss>0?'+':'')+loss+'%')+
            (f.lines!=null?' · '+f.lines+' non-empty lines':'')+(f.chars!=null?' · '+f.chars.toLocaleString()+' characters':'')+'</small>'+
            '<p>'+e(f.why)+'</p><div class="ir-tools">'+btn('details','View & compare')+btn('history','History')+
            btn('choices','Choices','ir-primary')+'</div><div class="ir-more"></div></article>';
        });
        body.innerHTML=html+(!shown?'<p>No individual files need attention.</p>':'');
        foot.innerHTML=acknowledge()+'<div class="ir-tools">'+btn('cancel',gate?'Go back':'Done')+
          (gate?btn('continue',r.critical?'Confirm '+gate.toLowerCase():'Continue to '+gate.toLowerCase(),'ir-primary'):'')+'</div>';
        const agree=foot.querySelector('input');
        if(agree){
          const go=foot.querySelector('[data-ir="continue"]');
          go.disabled=true;agree.onchange=()=>{go.disabled=!agree.checked;};
        }
      }
      function choices(f){
        const options=[['accept','Accept version'],['dismiss','Dismiss warning']];
        if(f.level==='info')options.push(['minified','Mark intentionally minified']);
        if(['review','info'].includes(f.level)){
          if(f.folder)options.push(['folder','Trust folder · '+f.folder]);
          if(f.ext)options.push(['type','Trust type · '+f.ext]);
        }
        if(!gate&&f.restorable)options.push(['restore','Restore last commit']);
        return '<p>Choose how to handle this finding. You can read what each option does before confirming.</p>'+
          '<div class="ir-tools">'+options.map(([k,t])=>btn('ask:'+k,t)).join('')+'</div>'+
          (r.scope==='push'?'<p>Go back to fix the file before pushing. On a server, commit your correction first. A phone push uses the selected working files.</p>':'')+
          (r.scope==='staged'&&!r.phone?'<p>To change this copy, unstage the file in Git. Restore the working file from its own review, then stage again.</p>':'');
      }
      async function reload(){
        const d=await call('scan');
        if(gate&&d.report.token!==report.token)throw Error('Selection changed. Go back and review the new snapshot.');
        r=d.report;rules=d.rules||[];render();
      }
      async function handle(el){
        const [action,arg]=el.dataset.ir.split(':');
        const article=el.closest('article'), more=article?.querySelector('.ir-more'), f=article?r.items[+article.dataset.index]:null;
        if(action==='cancel')return box.close();
        if(action==='continue'){
          if(!valid())throw Error('The repository changed. Go back to Git.');
          if(!r.critical||foot.querySelector('input').checked){answer=r.token;box.close();}
          return;
        }
        if(action==='filter'){filter=filter==='open'?'all':'open';return render();}
        if(action==='refresh')return reload();
        if(action==='rules'){settings=!settings;return reload();}
        if(action==='forget'){
          el.outerHTML=btn('remove:'+arg,'Confirm removal');return;
        }
        if(action==='remove'){
          await call('forget',{rule:rules[+arg]});dirty=true;return reload();
        }
        if(action==='choices'){more.innerHTML=choices(f);return;}
        if(action==='ask'){
          more.innerHTML='<p>'+e(arg==='restore'&&r.phone?'Replace the phone file with the last local commit. The current copy is backed up in private app storage. This does not change GitHub.':advice[arg])+'</p><div class="ir-tools">'+btn('choices','Back')+btn('apply:'+arg,'Confirm · '+el.textContent,'ir-primary')+'</div>';return;
        }
        if(action==='apply'){
          const d=await call(arg,{id:f.id});
          dirty=true;
          if(d.restored){box.close();return;}
          status.textContent=arg==='restore'?'Working file restored. Check staged changes.'+(d.backup?' Backup saved in '+d.backup:''):'Decision saved for this repository.';
          return reload();
        }
        if(action==='details'||action==='history'){
          const d=await call('details',{id:f.id,historyOnly:action==='history'});
          const pane=(label,v,n)=>'<div><b>'+e(label)+'</b><pre tabindex="0">'+e(n==null?'File absent':v==null?'Content preview unavailable':v===''?'Empty file':v)+'</pre></div>';
          more.innerHTML=action==='history'?'<small>'+e(d.historyLabel||'Recent commits for this path')+'</small>'+(d.history?.map(([h,date,t])=>'<p><code>'+e(h.slice(0,10))+'</code> '+e(date)+' · '+e(t)+'</p>').join('')||
            '<p>No local commits found for this path.</p>'):'<p>Content previews show up to 96 KB per version. Check the original file for the full contents.</p><div class="ir-compare">'+pane('Previous',d.previous,f.before)+pane('Proposed',d.current,f.after)+'</div>';
        }
      }
      box.onclick=async ev=>{
        const el=ev.target.closest('[data-ir]');
        if(!el||pending)return;
        pending=true;status.textContent='';
        try{await handle(el);}catch(err){status.textContent=err.message;}
        finally{pending=false;}
      };
      render();box.showModal();
    });
  }
  return {open,summary,needs};
})();
