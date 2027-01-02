// Navigation only. Messages can come from older services and persisted notices.
// Never use message contents as selectors, actions, URLs, paths or commands.
window.LayaGuidance=(()=>{
'use strict';
const targets={
 commit:['Review commit','git','[data-act=commit],[data-act=svc-batch]','Changes'],
 stash:['Stash changes','git','[data-act=stash],[data-act=svc-decision][data-arg=all]','Changes'],
 changes:['Review changes','git','.pick,[data-work-file],[data-file-summary]','Changes'],
 conflicts:['Review conflicts','git','[data-act=svc-diff],.pick,[data-file-summary]','Changes'],
 stage:['Stage files','git','[data-act=svc-decision][data-arg=stage],[data-act=svc-stage],[data-act=commit]','Changes'],
 unstage:['Unstage files','git','[data-act=svc-unstage],[data-act=svc-decision][data-arg^="unstage|"]','Changes'],
 untrack:['Stop tracking','git','[data-act=decision][data-arg=untrack],[data-act=svc-decision][data-arg=untrack]','Changes'],
 ignore:['Review ignored files','git','[data-act=svc-ignored],[data-act=decision][data-arg=ignore]','Changes'],
 integrity:['Review findings','git','[data-act=phoneReview],[data-act=svc-integrity],[data-act=svc-batch]','Changes'],
 identity:['Commit identity','git','[data-act=authorEdit],[data-act=svc-identity]','Changes'],
 stashes:['Saved stashes','git','[data-act=restore],[data-act=svc-decision][data-arg^="restoreStash|"],[data-git-tab=Stashes]','Stashes'],
 branch:['Branches','git','[data-git-tab=Branches]','Branches'],
 bundle:['Import Git bundle','repos','[data-act=openBundle],[data-act=projectActions]'],
 editor:['Save file','editor','[data-act=save]'],
 live:['Review Aider session','tools','[data-go=live],[data-act=tool][data-arg=live]'],
 outgoing:['Outgoing commits','sync','[data-act=svc-outgoing],[data-act=wire][data-arg=push]'],
 history:['Commit history','git','#historyFilter','History'],
 recovery:['Review backups','git','[data-act=workbench][data-arg=recovery]','Recovery'],
 move:['Move files','files','[data-act=workbench][data-arg=files]'],
 files:['Manage files','files','[data-act=workbench][data-arg=files]'],
 add:['Add files','files','[data-act=file][data-arg=""],[data-act=import]'],
 compare:['Compare files','files','[data-act=workbench][data-arg=compare]'],
 copy:['Copy files','files','[data-act=workbench][data-arg=files]'],
 sync:['Review sync','sync','[data-act=checkCopy],[data-act=wire],[data-act=svc-preview],[data-act=svc-setup]'],
 connect:['Connect GitHub','sync','[data-act=wire][data-arg=fetch],[data-act=svc-setup]'],
 disconnect:['Review disconnect','sync','[data-act=unlink],[data-act=svc-disconnect]'],
 fetch:['Review fetch','sync','[data-act=wire][data-arg=fetch],[data-act=svc-fetch]'],
 check:['Check GitHub','sync','[data-act=checkCopy]'],
 pull:['Review pull','sync','[data-act=wire][data-arg=pull],[data-act=svc-preview][data-arg=pull],[data-act=svc-preview][data-arg=populate]'],
 push:['Review push','sync','[data-act=wire][data-arg=push],[data-act=svc-preview][data-arg=push]'],
 publish:['Push to another branch','sync','[data-act=wire][data-arg=checkpoint],[data-act=svc-preview][data-arg=publish]'],
 rebase:['Safe rebase','sync','[data-act=wire][data-arg=rebase],[data-act=svc-preview][data-arg=safe]'],
 park:['Stash & pull','sync','[data-act=wire][data-arg=park],[data-act=svc-preview][data-arg=park]'],
 merge:['Review merge','sync','[data-act=wire][data-arg=merge],[data-act=svc-preview][data-arg=merge]'],
 clone:['Clone alongside','sync','[data-act=wire][data-arg=sibling],[data-act=svc-clone]'],
 resume:['Continue operation','sync','[data-act=svc-operation][data-arg=continue]'],
 abort:['Review abort','sync','[data-act=svc-operation][data-arg=abort]'],
 account:['Choose account','accounts','[data-act=assignCopy],[data-act=assignSingle],[data-act=editAccount],[data-act=advancedAccounts]'],
 accounts:['Manage accounts','accounts','[data-act=editAccount],[data-act=advancedAccounts],[data-act=assignCopy]'],
 newrepo:['Add or clone','repos','[data-act=projectActions]'],
 create:['Create on GitHub','sync','[data-act=hub][data-arg=create],[data-act=svc-createRemote]'],
 advanced:['Advanced Sync','sync','[data-go=serverSync]'],
 closefile:['Close editor','editor','[data-act=discard]'],
 scan:['Check all repositories','repos','[data-act=checkProjects]'],
 details:['Installation details','updates','[data-act=serviceDetails]'],
 repos:['Choose repository','repos','[data-act=choose],#repoFilter,[data-act=projectActions]'],
 storage:['Phone storage','settings','[data-act=storage]'],
 server:['Server connection','services','[data-act=connect],[data-act=refresh]'],
 updates:['Check versions','updates','[data-act=check],#windowsUpdate button,[data-act=serviceRelease],[data-act=previewService]'],
 service:['Server update','updates','[data-act=previewService],[data-act=maintainService],#windowsUpdate button,[data-act=serviceRelease]'],
 termux:['Server setup','updates','[data-act=tx-panel]'],
 start:['Start server','updates','[data-act=launchService],[data-act=connect]'],
 profile:['Startup profile','updates','[data-act=guide][data-arg=config]'],
 refresh:['Refresh view','current','[data-act=refresh]'],
 activity:['View activity','activity','[data-activity]']
};
// Match whole instructions or distinctive clauses. More specific alternatives
// come first so a prerequisite ("before pushing") never becomes a push CTA.
const rules=[
 [/command access|external apps|server setup|(?:open|install|repair|check) termux|termux (?:settings|blocked|command|rejected|check)|missing (?:maintenance|startup) launcher|android (?:command )?permission/i,'termux profile'],
 [/refresh sync and validate/i,'sync connect'],
 [/refresh sync/i,'sync'],
 [/review this stash in desktop git/i,'stashes'],
 [/review non-standard paths|check nested repositories/i,'files'],
 [/check permissions and free space|choose a different name to preserve the existing connection/i,'accounts'],
 [/save failed\. check file changes/i,'changes'],
 [/check github for a newer release/i,'updates'],
 [/add or clone a repository/i,'newrepo'],
 [/connect github in sync|connect it separately|review the current destination|review github setup in sync|check the fetch and push addresses/i,'connect'],
 [/manage server profiles in github accounts/i,'accounts create'],
 [/refresh the list|review the repository details|refresh the selected copy|check the active repository|select (?:a (?:git )?|the local )repository[. ]/i,'repos'],
 [/finish the active operation/i,'sync changes'],
 [/use advanced sync/i,'advanced'],
 [/choose pull, push or populate/i,'pull push'],
 [/use a branch based on github/i,'branch'],
 [/review sync again|review this action again|review divergent history before/i,'sync'],
 [/review the update again/i,'service'],
 [/refresh the history|full commit id|commit with one parent/i,'history'],
 [/save or close the current draft/i,'editor closefile'],
 [/stage files before|use whole-file staging/i,'stage'],
 [/review the commit again|review them before committing/i,'commit'],
 [/update the server or refresh git/i,'service changes'],
 [/resolve and stage the conflicted files/i,'conflicts stage'],
 [/review protected staged files|review critical staged changes/i,'integrity'],
 [/choose sections from a fresh review|review the file again|review its files individually|review the working (?:tree|copy)|choose a modified tracked|check the latest changes|review unavailable|select (?:changed, )?eligible files|select files\.|choose valid files/i,'changes'],
 [/review \.gitignore manually/i,'files'],
 [/select (?:the original |the )phone folder/i,'storage'],
 [/choose an unused destination|choose a regular file and an unused destination/i,'move'],
 [/missing git head|restore the original folder/i,'recovery'],
 [/use server rebase/i,'server rebase'],
 [/use (?:the |a )?server for|check it on a server|review this bundle on a server/i,'server'],
 [/check the launcher, port/i,'profile start'],
 [/review the bundle again/i,'bundle'],
 [/verify (?:two connections|matching connections|the connection)|check (?:the login and token|this account)|choose an available token|add an https github account|restore the connection store|review this connection|new token or forget|review repository assignments|use a unique connection name/i,'accounts'],
 [/choose a github https connection|select an https github account|enter a github token for this push/i,'account'],
 [/set a commit author and email|enter your committer name/i,'identity'],
 [/connect this server|reconnect and review the selected service/i,'server'],
 [/profile saved\. refresh|review them again|reopen the tool/i,'refresh'],
 [/wait for (?:current transfers|other operations)|finish the current action first/i,'activity'],
 [/save (?:your|the) open file/i,'editor'],
 [/review the launch again|check the session|end the aider session/i,'live'],
 [/reopen the original copy/i,'repos'],
 [/select (?:a )?github connection|select a saved connection|choose a connection again/i,'account'],
 [/check all outgoing work|review outgoing commits first/i,'outgoing'],
 [/review other devices. work/i,'fetch compare'],
 [/start this profile manually/i,'start'],
 [/select a branch first/i,'branch'],
 [/select a backup/i,'recovery'],
 [/review this bundle again/i,'bundle'],
 [/select files to commit|select a file with an extension/i,'changes'],
 [/open installation details/i,'details'],
 [/pull or merge first/i,'pull merge'],
 [/review divergent history/i,'history sync'],
 [/commit before merging/i,'commit'],
 [/refresh the push/i,'push'],
 [/review stop tracking and the ignore rule/i,'untrack ignore'],
 [/review (?:this|the) git bundle|choose a (?:full version 2 git )?bundle/i,'bundle'],
 [/review the original folder|choose a writable directory|check storage[. ]/i,'storage'],
 [/choose files and a valid action|check the file selection|choose a file inside|check staged changes|local git changed/i,'changes'],
 [/review expired\. compare again|choose a phone revision/i,'compare'],
 [/open it in repositories and connect github/i,'repos connect'],
 [/refresh the server connection and check the repository/i,'server repos'],
 [/connect the matching layaider service/i,'server service'],
 [/check again before using server tools/i,'server'],
 [/check the port, launcher/i,'profile start server'],
 [/check the connection to layaider/i,'server'],
 [/review sync before pushing/i,'sync'],
 [/review (?:the )?pending .{0,15}\.gitignore|review the pending changes to \.gitignore/i,'changes'],
 [/review repository replacements|add or restore a connection/i,'accounts'],
 [/check installation details/i,'details'],
 [/start and verify this profile/i,'profile start'],
 [/check all to refresh/i,'scan'],
 [/select an active repo|choose a phone or server working copy|select a server repository|use the repositories tab/i,'repos'],
 [/review sync before publishing|open sync to (?:review|publish|push)/i,'sync'],
 [/connected . push to publish|preview a push|push to upload/i,'push'],
 [/pull the remote branch|pull to bring them/i,'pull'],
 [/fetch to check for newer commits|use fetch to refresh/i,'fetch'],
 [/resolve conflicts if prompted.+abort/i,'conflicts abort'],
 [/pull with rebase to replay your commits/i,'rebase push'],
 [/clone the github repository into another folder/i,'clone copy changes commit push'],
 [/select a connection with write access/i,'account connect push'],
 [/commit, stash, or move local changes/i,'commit stash move rebase'],
 [/commit or stash|commit your changes or stash/i,'commit stash'],
 [/safe rebase .+stash & pull/i,'rebase park'],
 [/safe rebase or merge|rebase or merge/i,'rebase merge'],
 [/stash a selection or use safe rebase/i,'stash rebase'],
 [/use pull or clone alongside/i,'pull clone'],
 [/push blocked\. fetch and reconcile/i,'fetch sync'],
 [/choose a separate backup branch or use push/i,'publish push'],
 [/choose another folder or use the server/i,'clone server'],
 [/clone github, then copy/i,'clone copy changes'],
 [/clone alongside, then compare/i,'clone compare'],
 [/finish or abort|continue or abort/i,'resume abort'],
 [/resolve .{0,70}(?:and use continue|and finish).{0,70}abort/i,'conflicts resume abort'],
 [/resolve conflicts and use continue/i,'conflicts resume'],
 [/resolve and stage conflicts/i,'conflicts stage'],
 [/(?:review|resolve) (?:the |any )?conflict|resolve unmerged/i,'conflicts'],
 [/inspect staging and recovery|review the index and recovery|verify stashes and pending|saved stash and index/i,'changes stashes'],
 [/recovery branches and stashes/i,'branch stashes'],
 [/check the branch and recovery/i,'branch recovery'],
 [/review protected files and create a first commit/i,'integrity commit'],
 [/review (?:the )?saved stash|select an existing stash|inspect the selected stash|check (?:your )?stashes/i,'stashes'],
 [/inspect backups|review backups|check (?:the )?recovery|review (?:the )?recovery/i,'recovery'],
 [/move (?:the |an )?(?:ignored|protected|untracked)|move it to safety|move or remove them/i,'move'],
 [/preview pull with rebase|(?:choose|use|review|try) safe rebase|safe rebase can preserve/i,'rebase'],
 [/pull and review them|use pull to update|use pull into empty|pull (?:the )?(?:incoming|remote) (?:commits|changes) first/i,'pull'],
 [/connect now, make a first commit/i,'connect commit push'],
 [/fetch to check for incoming commits\. if github is empty/i,'fetch add commit'],
 [/add (?:a file|files) and make your first commit/i,'add commit'],
 [/connect it to a local repo to publish/i,'connect push'],
 [/(?:make|create|review) (?:a |the |your )?(?:first |local )?commit\b|commit first to create branches/i,'commit'],
 [/connect this branch explicitly, or switch back|connect a remote and select a valid branch/i,'connect branch'],
 [/select a connection and reconnect/i,'account connect'],
 [/switch to a local branch|check (?:the |your )?branch|review the new branch/i,'branch'],
 [/review and unlink/i,'disconnect'],
 [/select a writable github|choose (?:a |the )?(?:saved )?(?:github )?account|connect a github account|select a connection|use a saved account/i,'account'],
 [/choose two connections|edit this connection|check the selected connection|check access and expiry|use add token|save a login|verify two github|check the login and target|account changed\. review/i,'accounts'],
 [/commit identity differs/i,'identity account'],
 [/check (?:the )?author|set (?:your |the )?(?:commit |git )?identity|(?:set|configure) (?:your )?user\.name|please tell me who you are/i,'identity'],
 [/reconnect before syncing|remote .+ is missing\. connect|choose another remote name|review this remote|connect a remote|review (?:the )?destination|choose a valid destination branch|git config and reconnect/i,'connect'],
 [/fetch (?:again|first|and (?:confirm|review|fetch)|to (?:compare|restore))|refresh and fetch|fetch the latest/i,'fetch'],
 [/verify the branch on github|check github before retrying|refresh the repository status|check github for (?:changes|updates)/i,'check'],
 [/open sync again|branch changed\. review again|use sync to review|review a fresh preview|preview again|git review expired|working copy or connection changed|review (?:the |a )?push/i,'sync'],
 [/unstage selected|unstage (?:the |these )?files/i,'unstage'],
 [/use stop tracking/i,'untrack'],
 [/index and \.gitignore|review exclusions|ignore rules|select ignored files|ignored files or the index changed/i,'ignore'],
 [/review (?:and confirm |the )?(?:the )?critical|review protected tracked paths|review (?:the )?findings/i,'integrity'],
 [/refresh git|review (?:the |your )?(?:selection|current files|changes)|review pending|check changed paths|(?:select|choose) (?:at least one )?files?(?: in git)? first|select at least one file|review the file list|(?:staging|files|index|branch or author) changed\. (?:refresh|review)/i,'changes'],
 [/history changed\. review|review (?:the )?commit history|select a valid commit/i,'history'],
 [/local files changed|refresh the file list|reopen repository tools|open the tools again|inspect the folder|check the folder|review the folder|check (?:the )?working files/i,'files'],
 [/reconnect and select|reconnect this copy/i,'server repos'],
 [/choose a repository folder|refresh the phone folder|check phone storage|choose documents/i,'storage'],
 [/(?:choose|select|review|open) (?:a |the )?(?:selected )?(?:working copy|repository|project)(?: again| first| to continue)|from repositories to continue|refresh (?:the )?repositor|review the repository list|select the intended copy/i,'repos'],
 [/check the profile before starting/i,'profile'],
 [/start (?:the )?(?:local )?(?:server|service) to/i,'start server'],
 [/(?:check|connect|reconnect)(?: to)? (?:a |the )?(?:compatible |updated |local |python |layaider )*(?:server|service)\b|check server settings/i,'server'],
 [/check the server version|check the service version|update (?:the )?(?:layaider )?(?:server|service)|check server version/i,'service'],
 [/open updates|check (?:android and )?the installed version|check for updates|check stable versions/i,'updates'],
 [/open activity for details|see activity for progress/i,'activity'],
 [/review (?:it )?again\.$|check again\.$|refresh (?:first|before|and (?:try|review)|the (?:page|view))|try refreshing the view/i,'refresh']
];
function options(text){
 const message=String(text||'').replace(/\s+/g,' ').slice(0,2048);
 return rules.find(([pattern])=>pattern.test(message))?.[1].split(' ')||[];
}
const valid=id=>Object.prototype.hasOwnProperty.call(targets,id);
// A routing hint for crossing from the service panel to the workspace. It
// cannot select a repository or authorize access. Never put local paths in URLs.
function stamp(path){
 if(!path)return 'none';
 let h=2166136261;
 for(const c of String(path))h=Math.imul(h^c.codePointAt(0),16777619);
 return (h>>>0).toString(16);
}
function parse(route){
 const m=/^guide-([a-z]+)-([0-9a-f]{1,8}|none)$/.exec(route);
 return m&&valid(m[1])?{id:m[1],repo:m[2]}:null;
}
function markup(text,scope='',ids=null){
 if(!Array.isArray(ids)||!ids.length)ids=options(text);
 if(!ids.length)return '';
 const desk=document.documentElement.hasAttribute('data-desk');
 const key=desk?encodeURIComponent(scope):(/^(?:[0-9a-f]{1,8}|none)$/.test(scope)?scope:stamp(window.REPO_CACHE?.active));
 const links=ids.filter(id=>typeof id==='string'&&valid(id)).map(id=>{
  const label=targets[id][0].replace(/&/g,'&amp;');
  const content=label+' <span aria-hidden="true">→</span>';
  if(!desk&&id!=='activity'&&id!=='refresh')return '<a href="/desk.html#guide-'+id+'-'+key+'">'+content+'</a>';
  return '<button type="button" data-guide="'+id+'" data-scope="'+key+'">'+content+'</button>';
 }).join('');
 return links?'<span class="la-guide" role="group" aria-label="Open and highlight a control">'+links+'</span>':'';
}
let marked,timeout;
function clear(){
 if(!marked)return;
 marked.classList.remove('la-target');marked=null;clearTimeout(timeout);
}
function highlight(node){
 if(!node||!node.isConnected||node.closest('[hidden],[inert]'))return false;
 for(let p=node;p;p=p.parentElement){
  if(p.tagName==='DETAILS'&&!p.open){
   // A temporary reveal should not overwrite a saved detail-level preference.
   if(p.dataset.pref!==undefined)p.dataset.pref='true';
   p.open=true;
  }
 }
 clear();marked=node;
 node.classList.add('la-target');
 if(node.tabIndex<0||node.disabled)node.setAttribute('tabindex','-1');
 node.focus({preventScroll:true});
 node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
 timeout=setTimeout(clear,9000);
 return true;
}
// Form errors and offline pages may already be in the correct view. Bind
// those controls to actual DOM nodes, never to arbitrary message text.
function local(container,choices){
 const group=document.createElement('span');group.className='la-guide';
 for(const [title,control] of choices){
  if(!control||control.closest('[hidden]'))continue;
  const button=document.createElement('button');button.type='button';
  button.textContent=title+' →';button.addEventListener('click',event=>{
   event.preventDefault();event.stopPropagation();
   const owner=button.closest('dialog');
   if(owner&&!owner.contains(control))owner.close();
   highlight(control);
  });
  group.append(button);
 }
 if(group.childElementCount)container.append(group);
}
function reveal(root,selector){
 for(const node of root.querySelectorAll(selector))if(highlight(node))return true;
 return false;
}
let visit;
document.addEventListener('click',event=>{
 const button=event.target.closest('button[data-guide]');
 if(!button||!valid(button.dataset.guide))return;
 event.preventDefault();event.stopPropagation();
 const id=button.dataset.guide;
 if(visit){
  let key;try{key=decodeURIComponent(button.dataset.scope||'')}catch{return}
  visit(id,key,button);
 }
 else if(id==='activity')window.LayaActivity?.open();
 else if(id==='refresh')reveal(document,'[data-job=check],[data-lc=refresh],#refreshBtn');
},true);
return {local,options,targets,markup,stamp,parse,highlight,reveal,clear,bind:fn=>{visit=fn}};
})();
