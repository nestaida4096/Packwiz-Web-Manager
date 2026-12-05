import TOML from 'https://esm.sh/@iarna/toml@2.2.5';

const $ = id => document.getElementById(id);
const state = { token: '', files: new Map(), original: new Map(), changes: new Map(), mods: [], search: [], updateCandidates: [], connected: false, repoMeta: null, constraints: null, fileLimit: 80, repoTree: [], expandedFolders: new Set(), packwizInitialized: false, integrityRepairPath: null };
const API = 'https://api.github.com';
const headers = () => ({Accept:'application/vnd.github+json', Authorization:`Bearer ${state.token}`, 'X-GitHub-Api-Version':'2022-11-28'});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const status = (id,msg,type='') => { const el=$(id); el.textContent=msg; el.className='status '+type; };
function assertConnected(){if(!state.connected||!state.token)throw Error('GitHub リポジトリへ接続してください。');}
function showBusy(title='リポジトリを読み込み中'){ $('busyTitle').textContent=title; updateBusy(0,'GitHub に接続しています…','開始'); const d=$('busyDialog'); if(!d.open)d.showModal(); }
function updateBusy(percent,message,step='処理中'){const n=Math.max(0,Math.min(100,Math.round(percent)));$('busyMessage').textContent=message;$('busyPercent').textContent=`${n}%`;$('busyStep').textContent=step;$('busyProgressBar').style.width=`${n}%`;$('busyProgress').setAttribute('aria-valuenow',String(n));}
function hideBusy(){const d=$('busyDialog');if(d.open)d.close();}
async function fetchJson(url,label){const r=await fetch(url);if(!r.ok)throw Error(`${label}: HTTP ${r.status}`);return r.json();}
async function loadGameVersions(){const items=await fetchJson('https://api.modrinth.com/v2/tag/game_version','Minecraft バージョン一覧');return items.filter(x=>x.version_type==='release').map(x=>x.version);}
async function loadLoaderVersions(loader,minecraft){
 if(!minecraft)return [];
 if(loader==='fabric'){const a=await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(minecraft)}`,'Fabric バージョン一覧');return a.map(x=>x.loader?.version).filter(Boolean);}
 if(loader==='quilt'){const a=await fetchJson(`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(minecraft)}`,'Quilt バージョン一覧');return a.map(x=>x.loader?.version).filter(Boolean);}
 // Forge Promotions API は CORS ヘッダーがないため、ブラウザーから直接取得しない。
 if(loader==='forge')return [];
 if(loader==='neoforge'){const r=await fetch('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml');if(!r.ok)throw Error(`NeoForge バージョン一覧: HTTP ${r.status}`);const xml=new DOMParser().parseFromString(await r.text(),'application/xml');return [...xml.querySelectorAll('version')].map(x=>x.textContent.trim()).filter(v=>v.startsWith(minecraft.replace(/^1\./,'')+'.')||v.startsWith(minecraft+'.')).reverse();}
 return [];
}
async function refreshVersionSelectors(){
 const mc=$('mcVersion'),loader=$('loader'),lv=$('loaderVersion'),manual=$('loaderVersionManual');
 let oldMc=state.constraints?.minecraft||mc.value,oldLoader=state.constraints?.loader||loader.value,oldLv=lv.value;
 try{const raw=state.changes.get('pack.toml')?.text??state.files.get('pack.toml')?.text;if(raw){const versions=parseToml(raw,'pack.toml').versions||{};oldMc=String(versions.minecraft||oldMc);oldLoader=['fabric','forge','neoforge','quilt'].find(k=>versions[k])||oldLoader;oldLv=String(versions[oldLoader]||oldLv);}}catch{}
 loader.value=oldLoader;
 const games=await loadGameVersions();if(oldMc&&!games.includes(oldMc))games.unshift(oldMc);mc.replaceChildren(...games.map(v=>new Option(v,v)));if(games.includes(oldMc))mc.value=oldMc;else if(games.length)mc.value=games[0];
 const isForge=loader.value==='forge';
 lv.hidden=isForge;lv.disabled=isForge;manual.hidden=!isForge;manual.disabled=!isForge;
 if(isForge){manual.value=oldLv||'';status('versionConfigStatus',`${games.length} 件の Minecraft バージョンを取得しました。Forge バージョンは手動で入力してください。`,'ok');return;}
 const versions=await loadLoaderVersions(loader.value,mc.value);if(oldLv&&!versions.includes(oldLv))versions.unshift(oldLv);lv.replaceChildren(...versions.map(v=>new Option(v,v)));if(versions.includes(oldLv))lv.value=oldLv;else if(versions.length)lv.value=versions[0];else lv.add(new Option('候補なし',''));
 status('versionConfigStatus',`${games.length} 件の Minecraft バージョン、${versions.length} 件の ${loader.value} バージョンを取得しました。`,'ok');
}
async function applyPackVersions(){assertConnected();try{const path='pack.toml';const raw=state.changes.get('pack.toml')?.text??state.files.get('pack.toml')?.text;if(!raw)throw Error('pack.toml が読み込まれていません。');const pack=parseToml(raw,path);pack.versions=pack.versions||{};const loader=$('loader').value,mc=$('mcVersion').value,lv=(loader==='forge'?$('loaderVersionManual').value:$('loaderVersion').value).trim();if(!mc||!loader||!lv)throw Error('Minecraft と Mod Loader のバージョンをすべて入力・選択してください。');if(loader==='forge'&&!/^\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(lv))throw Error('Forge バージョンは 47.4.0 のような形式で入力してください。');pack.versions.minecraft=mc;for(const key of ['fabric','forge','neoforge','quilt'])delete pack.versions[key];pack.versions[loader]=lv;const text=TOML.stringify(pack).trimEnd()+'\n';setChange(path,text,{indexable:false});state.constraints=getPackConstraints();status('versionConfigStatus',`pack.toml の変更予定に適用しました: Minecraft ${mc} / ${loader} ${lv}`,'ok');}catch(e){status('versionConfigStatus',e.message,'error');}}

async function gh(path, opts={}) { const r=await fetch(API+path,{...opts,headers:{...headers(),...(opts.headers||{})}}); const data= r.status===204?null:await r.json().catch(()=>null); if(!r.ok)throw Error(data?.message||`GitHub API error: ${r.status}`); return data; }
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
async function getContent(path){const d=await gh(`/repos/${encodeURIComponent($('owner').value.trim())}/${encodeURIComponent($('repo').value.trim())}/contents/${encPath(path)}?ref=${encodeURIComponent($('branch').value.trim()||'main')}`); if(Array.isArray(d))throw Error(`${path} はディレクトリです`); const text=decodeURIComponent(escape(atob(d.content.replace(/\n/g,'')))); return {text,sha:d.sha};}
function b64utf8(s){const bytes=new TextEncoder().encode(s);let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);}
async function sha256(s){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function sha512(s){const hash=await crypto.subtle.digest('SHA-512',new TextEncoder().encode(s));return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function hashInfo(file){for(const format of ['sha512','sha1','sha256','md5'])if(file?.hashes?.[format])return {format,hash:file.hashes[format]};return null;}
function tomlString(s){return JSON.stringify(String(s));}
function parseToml(s,path){try{return TOML.parse(s);}catch(e){throw Error(`${path} の TOML 構文エラー: ${e.message}`);}}
function setChange(path,text,options={}){const previous=state.changes.get(path);state.changes.set(path,{text,sha:state.files.get(path)?.sha||null,original:state.original.get(path)??null,indexable:options.indexable??previous?.indexable??path.endsWith('.pw.toml')});renderChanges();}
function renderChanges(){const el=$('changeList');if(!state.changes.size){el.innerHTML='<p class="hint">変更はありません。</p>';return;}el.innerHTML='';for(const [path,c] of state.changes){const row=document.createElement('div');row.className='change-row';row.innerHTML=`<div><strong>${esc(path)}</strong><p class="hint">${c.original===null?'新規ファイル':'変更済みファイル'}</p></div><button data-revert="${esc(path)}">取り消す</button>`;el.append(row);}el.querySelectorAll('[data-revert]').forEach(b=>b.onclick=()=>{state.changes.delete(b.dataset.revert);renderChanges();});}
async function loadRepositoryTree(){
 const owner=encodeURIComponent($('owner').value.trim()),repo=encodeURIComponent($('repo').value.trim()),branch=($('branch').value.trim()||'main').split('/').map(encodeURIComponent).join('/');
 const ref=await gh(`/repos/${owner}/${repo}/git/ref/heads/${branch}`);
 const commit=await gh(`/repos/${owner}/${repo}/git/commits/${ref.object.sha}`);
 const tree=await gh(`/repos/${owner}/${repo}/git/trees/${commit.tree.sha}?recursive=1`);
 if(tree.truncated)throw Error('リポジトリのファイル数が GitHub API の取得上限を超えています。完全な一覧を表示できません。');
 state.repoTree=(tree.tree||[]).filter(item=>item.type==='blob'||item.type==='tree').map(item=>({path:item.path,type:item.type,size:item.size||0}));
}
function wildcardRegex(pattern){
 let source='';
 const slash=String.fromCharCode(92);
 const special=slash+'^$.*+?()[]{}|';
 for(const char of pattern.toLowerCase()){
  if(char==='*')source+='.*';
  else if(char==='?')source+='.';
  else source+=(special.includes(char)?slash:'')+char;
 }
 return new RegExp('^'+source+'$','i');
}
function renderMods(){
 const el=$('modList');el.innerHTML='';
 const pattern=($('fileFilter')?.value||'').trim();
 const matcher=pattern?wildcardRegex(pattern):null;
 const side=$('sideFilter')?.value||'all';
 const optional=$('optionalFilter')?.value||'all';
 const indexed=new Map(state.mods.map(m=>[m.path,m]));
 const entries=new Map();
 for(const item of state.repoTree||[]){
  if(item.type!=='blob')continue;
  const pending=state.changes.get(item.path);
  if(pending?.deleted)continue;
  entries.set(item.path,{path:item.path,name:item.path.split('/').pop(),source:'repository',size:item.size||0});
 }
 for(const m of state.mods)if(!entries.has(m.path))entries.set(m.path,{path:m.path,name:m.name,source:'index'});
 for(const [path,c] of state.changes){
  if(c.deleted){entries.delete(path);continue;}
  if(c.original===null||!entries.has(path))entries.set(path,{path,name:c.filename||path.split('/').pop(),source:'pending',size:c.size||0});
 }
 const filtered=[...entries.values()].filter(file=>{
  const meta=indexed.get(file.path)?.obj||{};
  const modSide=['client','server','both'].includes(String(meta.side||'').toLowerCase())?String(meta.side).toLowerCase():'unknown';
  const isOptional=meta.option?.optional===true;
  const matchesName=!pattern||(matcher&&(matcher.test(file.path.toLowerCase())||matcher.test(file.name.toLowerCase())));
  return (side==='all'||modSide===side)&&(optional==='all'||(optional==='optional'?isOptional:!isOptional))&&matchesName;
 });
 $('fileCount').textContent=filtered.length+' 件（リポジトリ全体）';
 if(!filtered.length){el.innerHTML='<p class="hint">'+(state.repoTree.length?'検索条件に一致するファイルはありません。':'リポジトリにファイルがありません。')+'</p>';$('showMoreFiles').hidden=true;return;}
 const visible=new Set(filtered.map(x=>x.path));
 const directories=new Map();
 for(const file of filtered){
  const parts=file.path.split('/');
  for(let i=1;i<parts.length;i++){
   const dir=parts.slice(0,i).join('/');
   if(!directories.has(dir))directories.set(dir,new Set());
   directories.get(dir).add(file.path);
  }
 }
 const root={dirs:new Map(),files:[]};
 for(const file of filtered){
  const parts=file.path.split('/');let node=root;
  for(const part of parts.slice(0,-1)){
   if(!node.dirs.has(part))node.dirs.set(part,{path:node.path?node.path+'/'+part:part,dirs:new Map(),files:[]});
   node=node.dirs.get(part);
  }
  node.files.push(file);
 }
 const renderNode=(node)=>{
  const dirs=[...node.dirs.values()].sort((a,b)=>a.path.localeCompare(b.path));
  const files=node.files.sort((a,b)=>a.name.localeCompare(b.name));
  let html='';
  for(const dir of dirs){
   const open=state.expandedFolders.has(dir.path)||!!pattern;
   html+='<details class="tree-folder" data-folder="'+esc(dir.path)+'" '+(open?'open':'')+'><summary><span class="tree-folder-icon">▸</span><span class="tree-name">'+esc(dir.path.split('/').pop())+'</span><small>'+directories.get(dir.path)?.size+' 件</small></summary><div class="tree-children">'+renderNode(dir)+'</div></details>';
  }
  for(const file of files){
   const m=indexed.get(file.path),meta=m?.obj||{};
   const kind=m?.isMeta?'Packwiz メタデータ':(/\\.jar$/i.test(file.path)?'JAR ファイル':m?'インデックス登録ファイル':'リポジトリファイル');
   const canEdit=/\\.(pw\\.toml|toml|json|cfg|conf|txt|properties|yml|yaml|mcmeta)$/i.test(file.path)&&!m?.isBinary;
   const statusLabel=state.changes.get(file.path)?.deleted?'削除予定':state.changes.has(file.path)?'変更予定':m?'Packwiz 登録':'未登録';
   html+='<div class="tree-file"><label><input type="checkbox" value="'+esc(file.path)+'"><span class="tree-file-icon">'+(/\\.jar$/i.test(file.path)?'JAR':'FILE')+'</span><span class="tree-file-copy"><strong>'+esc(file.name)+'</strong><small>'+esc(file.path)+' · '+esc(kind)+(m?.projectId?' · Modrinth ID: '+esc(m.projectId):(m?.curseforgeId?' · CurseForge ID: '+esc(m.curseforgeId):''))+'</small></span></label><span class="tree-file-status">'+esc(statusLabel)+'</span>'+(canEdit?'<button class="secondary" data-edit="'+esc(file.path)+'">編集</button>':'')+'</div>';
  }
  return html;
 };
 el.innerHTML='<div class="repository-tree"><div class="tree-root"><span>⌂</span><strong>/</strong><small>リポジトリルート</small></div>'+renderNode(root)+'</div>';
 el.querySelectorAll('details[data-folder]').forEach(d=>d.addEventListener('toggle',()=>{if(d.open)state.expandedFolders.add(d.dataset.folder);else state.expandedFolders.delete(d.dataset.folder);}));
 $('showMoreFiles').hidden=true;
 el.querySelectorAll('[data-edit]').forEach(b=>b.onclick=async()=>{try{const path=b.dataset.edit;if(!$('tomlFile').querySelector('option[value="'+CSS.escape(path)+'"]'))$('tomlFile').add(new Option(path,path));$('tomlFile').value=path;await loadTomlFile(path);}catch(e){status('repoStatus',e.message,'error');}});
}
function hasSinytraConnector(){
 // Prefer the known Modrinth project ID and explicit display/path names to avoid
 // treating unrelated projects with 'connector' in their name as the compatibility layer.
 return state.mods.some(m => {
  const id=String(m.projectId||m.obj?.update?.modrinth?.['mod-id']||'').toLowerCase();
  const name=String(m.name||m.obj?.name||'');
  const path=String(m.path||'').split('/').pop()||'';
  return id==='u58r1tmw' || /sinytra[ _-]*connector/i.test(name) || /sinytra[ _-]*connector/i.test(path) || (/^connector[-_.].*\.jar$/i.test(path) && /^mods\//i.test(String(m.path||'')));
 });
}
function getPackConstraints(){
 const raw=state.changes.get('pack.toml')?.text??state.files.get('pack.toml')?.text;if(!raw)throw Error('pack.toml が読み込まれていません。');
 const pack=parseToml(raw,'pack.toml'), versions=pack.versions||{};const minecraft=String(versions.minecraft||'').trim();
 const loaders=['fabric','forge','neoforge','quilt'].filter(k=>versions[k]!==undefined&&String(versions[k]).trim()&&String(versions[k]).trim()!=='*');
 if(!minecraft)throw Error('pack.toml の [versions].minecraft が不明です。互換性を確認できないため追加・更新を停止しました。');
 if(loaders.length!==1)throw Error('pack.toml の [versions] から Mod Loader を一意に特定できません。互換性を確認できないため追加・更新を停止しました.');
 const loader=loaders[0];
 // Sinytra Connector allows Fabric mods to run in Forge environments. Only expand
 // the accepted loaders when the pack is actually Forge and Connector is indexed.
 const connectorEnabled=loader==='forge'&&hasSinytraConnector();
 const acceptedLoaders=[loader];
 if(loader==='quilt')acceptedLoaders.push('fabric');
 if(loader==='neoforge')acceptedLoaders.push('forge');
 if(connectorEnabled)acceptedLoaders.push('fabric');
 return {minecraft,loader,acceptedLoaders:[...new Set(acceptedLoaders)],connectorEnabled};
}
function versionCompatible(v,c){
 if(!v||!Array.isArray(v.game_versions)||!Array.isArray(v.loaders))return false;
 if(!v.game_versions.includes(c.minecraft))return false;
 const accepted=new Set(c.acceptedLoaders||[c.loader]);
 return v.loaders.some(l=>accepted.has(String(l).toLowerCase()));
}
async function loadRepo(){
 assertConnected();
 updateBusy(5,'Packwiz 設定ファイルを確認しています…','設定ファイル');
 state.files.clear();state.original.clear();state.changes.clear();state.mods=[];state.updateCandidates=[];state.constraints=null;state.packwizInitialized=false;renderUpdateCandidates();
 for(const path of ['pack.toml','index.toml']){
  try{const c=await getContent(path);state.files.set(path,c);state.original.set(path,c.text);}
  catch(e){if(!String(e.message).includes('404')&&!String(e.message).includes('Not Found')&&!String(e.message).toLowerCase().includes('empty'))throw e;}
 }
 const hasPack=state.files.has('pack.toml'),hasIndex=state.files.has('index.toml');
 state.packwizInitialized=hasPack&&hasIndex;
 $('initializePackPanel').hidden=hasPack;
 $('integrityPanel').hidden=!hasPack;
 if(hasPack){try{state.constraints=getPackConstraints();$('mcVersion').value=state.constraints.minecraft;$('loader').value=state.constraints.loader;}catch(e){status('repoStatus','pack.toml を読み込みましたが、互換性設定に問題があります: '+e.message,'error');}}
 updateBusy(12,'リポジトリ全体のファイルツリーを取得しています…','ファイルツリー');
 await loadRepositoryTree();
 updateBusy(18,'index.toml の登録内容を解析しています…','インデックス解析');
 let entries=[];if(hasIndex){const idx=parseToml(state.files.get('index.toml').text,'index.toml');entries=Array.isArray(idx.files)?idx.files:[];}
 const valid=entries.map(entry=>({entry,path:String(entry.file||'')})).filter(x=>x.path&&!x.path.startsWith('/')&&!x.path.split('/').includes('..'));
 const tasks=valid.filter(x=>x.path.endsWith('.pw.toml'));const metadata=new Map();let cursor=0,completed=0;
 async function worker(){while(cursor<tasks.length){const task=tasks[cursor++];try{const content=await getContent(task.path);state.files.set(task.path,content);state.original.set(task.path,content.text);const obj=parseToml(content.text,task.path);metadata.set(task.path,{obj,name:obj.name||task.path.split('/').pop().replace(/\.pw\.toml$/,''),projectId:obj.update?.modrinth?.['mod-id']||null,curseforgeId:obj.update?.curseforge?.['project-id']||null});}catch(error){console.warn('Could not load Packwiz metadata',task.path,error);}completed++;updateBusy(20+Math.round(completed/Math.max(tasks.length,1)*65),'.pw.toml '+completed+'/'+tasks.length+' 件を読み込んでいます…','Mod メタデータ');}}
 await Promise.all(Array.from({length:Math.min(8,Math.max(1,tasks.length))},()=>worker()));
 for(const {entry,path} of valid){const meta=metadata.get(path),isMeta=entry.metafile===true&&path.endsWith('.pw.toml');const name=meta?.name||path.split('/').pop().replace(/\.pw\.toml$/,'');const isBinary=/\.(jar|zip|png|jpg|jpeg|webp|ogg|mp3|pdf|dat|nbt)$/i.test(path);if(!state.files.has(path))state.files.set(path,{sha:null,binary:isBinary});state.mods.push({path,name,projectId:meta?.projectId||null,curseforgeId:meta?.curseforgeId||null,obj:meta?.obj||null,entry,isMeta,isBinary});}
 renderMods();renderChanges();updateBusy(94,'表示内容と互換性設定を整えています…','画面更新');
 if(hasPack){try{state.constraints=getPackConstraints();const forgeOption=$('loader').querySelector('option[value="forge"]');if(forgeOption)forgeOption.textContent=state.constraints.connectorEnabled?'Forge + Fabric（Sinytra Connector 検出）':'Forge';status('repoStatus','接続成功: '+$('owner').value+'/'+$('repo').value+' @ '+$('branch').value+'\nindex.toml 登録ファイル: '+state.mods.length+' 件\nPackwiz メタデータ: '+metadata.size+' 件'+(!hasIndex?'\n警告: index.toml がありません。':'')+(state.constraints.connectorEnabled?'\nSinytra Connector を検出: Forge 環境で Fabric Mod も対象にします。':''),'ok');}catch(e){status('repoStatus','接続成功しましたが pack.toml の互換性設定を確認してください: '+e.message,'error');}}
 else status('repoStatus','GitHub 接続成功: '+$('owner').value+'/'+$('repo').value+' @ '+$('branch').value+'\nPackwiz の pack.toml が見つかりません。初期化フォームから mod パックとして登録できます。','ok');
 updateBusy(100,'リポジトリの読み込みが完了しました。','完了');
}
async function digestHex(text,format){
 const algorithms={sha1:'SHA-1',sha256:'SHA-256',sha384:'SHA-384',sha512:'SHA-512'};
 const algorithm=algorithms[String(format||'').toLowerCase()];if(!algorithm)throw Error('未対応ハッシュ形式: '+format);
 const digest=await crypto.subtle.digest(algorithm,new TextEncoder().encode(text));
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function sideIncludes(side,kind){const s=String(side||'both').toLowerCase();return s==='both'||s===kind;}
async function remoteFileExists(path){const owner=encodeURIComponent($('owner').value.trim()),repo=encodeURIComponent($('repo').value.trim()),branch=encodeURIComponent($('branch').value.trim()||'main');const data=await gh(`/repos/${owner}/${repo}/contents/${encPath(path)}?ref=${branch}`);return !Array.isArray(data);}
async function validatePackIntegrity(){
 assertConnected();updateBusy(2,'Packwiz 設定とインデックスを検証しています…','整合性検証');const out=$('integrityResults');out.innerHTML='';status('integrityStatus','整合性を検証しています…');
 const findings=[];const add=(level,title,detail,filePath=null)=>findings.push({level,title,detail,filePath});
 const packText=state.changes.get('pack.toml')?.text??state.files.get('pack.toml')?.text,indexText=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;
 if(!packText)add('error','pack.toml がありません','Packwiz 初期化を実行してください。');
 if(!indexText)add('error','index.toml がありません','Packwiz のインデックスが見つかりません。');
 let pack=null,idx=null,constraints=null;
 if(packText){try{pack=parseToml(packText,'pack.toml');if(!pack.name)add('error','パック名','pack.toml に name がありません。');if(!String(pack['pack-format']||'').startsWith('packwiz:'))add('error','pack-format','pack-format が packwiz: で始まっていません。');if(!pack.index?.file||!pack.index?.['hash-format']||!pack.index?.hash)add('error','index 設定','pack.toml の [index] に file / hash-format / hash が必要です。');constraints=getPackConstraints();add('ok','Minecraft / Mod Loader 設定',constraints.minecraft+' / '+constraints.loader+' '+(pack.versions?.[constraints.loader]||''));}catch(e){add('error','pack.toml の設定',e.message);}}
 if(indexText){try{idx=parseToml(indexText,'index.toml');if(idx.files===undefined)idx.files=[];if(!Array.isArray(idx.files))throw Error('files が配列ではありません。');if(!idx['hash-format'])add('error','index.toml hash-format','既定の hash-format がありません。');add('ok','index.toml の TOML 構文','files: '+idx.files.length+' 件');}catch(e){add('error','index.toml の構文',e.message);}}
 if(pack&&idx){
  const indexPath=String(pack.index?.file||'index.toml');
  if(indexPath!=='index.toml')add('warning','インデックス参照','pack.toml は '+indexPath+' を参照しています。現在の検証対象は index.toml です。ハッシュ照合は行いません。');
  else{const expected=String(pack.index?.hash||'').toLowerCase(),format=String(pack.index?.['hash-format']||'').toLowerCase();if(expected&&format){try{const actual=await digestHex(indexText,format);add(actual===expected?'ok':'error','index.toml ハッシュ',actual===expected?'pack.toml のハッシュと一致しています。':'不一致: expected '+expected+', actual '+actual);}catch(e){add('warning','index.toml ハッシュ',e.message);}}else add('warning','index.toml ハッシュ','pack.toml にハッシュ形式またはハッシュ値がありません。');}
  const seen=new Set();
  let checkedEntries=0;
  for(const entry of idx.files){
   checkedEntries++;updateBusy(5+Math.round(85*checkedEntries/Math.max(idx.files.length,1)),'登録ファイル '+checkedEntries+'/'+idx.files.length+' 件を検証しています…','ファイル検証');
   const path=String(entry.file||'');if(!path){add('error','空のファイルパス','index.toml に file がないエントリーがあります。');continue;}
   if(seen.has(path))add('error','重複したファイル登録',path);seen.add(path);
   if(!entry.hash)add('error','ファイルハッシュ',path+' に hash がありません。');if(!(entry['hash-format']||idx['hash-format']))add('error','ハッシュ形式',path+' に hash-format がなく、index.toml にも既定値がありません。');
   if(path.startsWith('/')||path.split('/').includes('..')){add('error','不正なファイルパス',path);continue;}
   if(entry.metafile===true&&!path.endsWith('.pw.toml'))add('warning','metafile の拡張子',path+' は .pw.toml ではありません。');
   if(path.endsWith('.pw.toml')){
    const content=state.changes.get(path)?.text??state.files.get(path)?.text;if(typeof content!=='string'){add('error','メタデータを取得できません',path+' が存在しないか読み込めません。',path);continue;}
    try{
     const obj=parseToml(content,path);
     if(!entry.metafile)add('warning','metafile フラグ',path+' に metafile = true がありません。',path);
     const side=String(obj.side||'both').toLowerCase();
     if(!['client','server','both'].includes(side))add('error','導入サイド',path+' の side が client/server/both のいずれでもありません。',path);
     if(!obj.download?.url||!obj.download?.hash||!obj.download?.['hash-format'])add('error','ダウンロード情報',path+' に URL / hash-format / hash のいずれかがありません。',path);
     const entryFormat=entry['hash-format']||idx['hash-format'];if(entry.hash&&entryFormat){try{const actual=await digestHex(content,entryFormat);if(actual!==String(entry.hash).toLowerCase())add('error','メタデータハッシュ',path+' の index.toml ハッシュが一致しません。',path);else add('ok','メタデータハッシュ',path+' のハッシュが一致しています。',path);}catch(e){add('warning','メタデータハッシュ',path+': '+e.message,path);}}else add('warning','メタデータハッシュ',path+' に index ハッシュ情報がありません。',path);
     const projectId=obj.update?.modrinth?.['mod-id'],versionId=obj.update?.modrinth?.version;
     if(projectId&&versionId){
      try{
       const [vr,pr]=await Promise.all([fetch('https://api.modrinth.com/v2/version/'+encodeURIComponent(versionId)),fetch('https://api.modrinth.com/v2/project/'+encodeURIComponent(projectId))]);
       if(!vr.ok||!pr.ok)throw Error('Modrinth API からバージョン / プロジェクト情報を取得できません (HTTP '+(!vr.ok?vr.status:pr.status)+')');
       const [v,p]=await Promise.all([vr.json(),pr.json()]);
       const gameKnown=Array.isArray(v.game_versions),loaderKnown=Array.isArray(v.loaders),gameOk=gameKnown&&!!constraints&&v.game_versions.includes(constraints.minecraft),accepted=constraints?.acceptedLoaders||[],loaderOk=loaderKnown&&!!constraints&&v.loaders.some(x=>accepted.includes(String(x).toLowerCase()));
       add(!gameKnown||!constraints?'unknown':gameOk?'ok':'error','Minecraft バージョン',path+': '+(!gameKnown||!constraints?'必要なバージョン情報を確認できません。':gameOk?'対応 '+constraints.minecraft:'現在の '+constraints.minecraft+' に非対応'),path);
       add(!loaderKnown||!constraints?'unknown':loaderOk?'ok':'error','Mod Loader',path+': '+(!loaderKnown||!constraints?'必要なローダー情報を確認できません。':loaderOk?'対応 '+accepted.join(', '):'現在の '+accepted.join(', ')+' に非対応'),path);
       const clientSide=String(p.client_side||'unknown').toLowerCase(),serverSide=String(p.server_side||'unknown').toLowerCase(),clientKnown=['required','optional','unsupported'].includes(clientSide),serverKnown=['required','optional','unsupported'].includes(serverSide),sideOk=!(clientSide==='unsupported'&&sideIncludes(side,'client'))&&!(serverSide==='unsupported'&&sideIncludes(side,'server'));
       add(!clientKnown||!serverKnown?'unknown':sideOk?'ok':'error','導入サイド',path+': '+(!clientKnown||!serverKnown?'Modrinth のサイド情報が不足しています。':sideOk?'side='+side+' はプロジェクトの対応範囲内':'side='+side+' ですがプロジェクト側が該当環境を unsupported としています。'),path);
      }catch(e){add('unknown','Modrinth 互換性',path+': '+e.message,path);}
     }else add('unknown','Minecraft / Loader 互換性',path+': Modrinth の project/version ID がないため自動判定できません。',path);
    }catch(e){add('error','メタデータ TOML',path+': '+e.message,path);}
   }else{try{await remoteFileExists(path);add('ok','ファイル参照',path+' は GitHub リポジトリに存在します。');}catch(e){add('error','ファイル参照',path+' を取得できません: '+e.message);}if(/\.jar$/i.test(path))add('unknown','JAR 互換性',path+': 配布元の互換性メタデータがないため自動判定できません。');else add('unknown','ファイルハッシュ',path+': バイナリ / 通常ファイルの内容ハッシュは現在の検証対象外です。');}
  }
 }
 const grouped=[],fileGroups=new Map();
 for(const f of findings){
  if(!f.filePath){grouped.push({level:f.level,title:f.title,items:[f]});continue;}
  let group=fileGroups.get(f.filePath);
  if(!group){group={filePath:f.filePath,items:[]};fileGroups.set(f.filePath,group);grouped.push(group);}
  group.items.push(f);
 }
 const severity={ok:0,unknown:1,warning:2,error:3};
 for(const group of grouped){
  const level=group.level||group.items.reduce((worst,item)=>severity[item.level]>severity[worst]?item.level:worst,'ok');
  const row=document.createElement('div');row.className='integrity-row '+level;
  const b=document.createElement('strong');b.textContent=({ok:'正常',warning:'警告',error:'不整合',unknown:'判定不能'})[level]+' · '+(group.filePath||group.title);row.append(b);
  if(group.filePath){
   const list=document.createElement('ul');list.className='integrity-check-list';
   for(const item of group.items){const li=document.createElement('li');const label=document.createElement('strong');label.textContent=({ok:'正常',warning:'警告',error:'不整合',unknown:'判定不能'})[item.level]+' · '+item.title+'：';li.append(label,document.createTextNode(item.detail));list.append(li);}
   row.append(list);
  }else{const p=document.createElement('p');p.textContent=group.items[0].detail;row.append(p);}
  if(group.filePath&&group.items.some(item=>item.level==='error'||item.level==='warning')){
   const actions=document.createElement('div');actions.className='integrity-row-actions';
   const repair=document.createElement('button');repair.type='button';repair.className='secondary';repair.textContent='修正案を作成';repair.dataset.repairPath=group.filePath;actions.append(repair);row.append(actions);
  }
  out.append(row);
 }
 out.querySelectorAll('[data-repair-path]').forEach(button=>button.addEventListener('click',()=>openIntegrityRepair(button.dataset.repairPath)));
 const counts={ok:0,warning:0,error:0,unknown:0};findings.forEach(f=>counts[f.level]++);status('integrityStatus','検証完了: 正常 '+counts.ok+' / 警告 '+counts.warning+' / 不整合 '+counts.error+' / 判定不能 '+counts.unknown,counts.error?'error':'ok');updateBusy(100,'整合性の検証が完了しました。','完了');
}
async function openIntegrityRepair(path){
 const content=state.changes.get(path)?.text??state.files.get(path)?.text;
 if(typeof content!=='string')throw Error(path+' の内容を読み込めません。');
 const idxText=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;
 if(!idxText)throw Error('index.toml がないため、メタデータのハッシュを更新できません。');
 let obj=null,proposalText=content,parseFailed=false;
 try{
  obj=parseToml(content,path);
  // Safe defaults are proposals only; the user reviews and edits the complete TOML before applying.
  if(!['client','server','both'].includes(String(obj.side||'').toLowerCase()))obj.side='both';
  if(!obj.download||typeof obj.download!=='object')obj.download={url:'','hash-format':'sha512',hash:''};
  else{
   if(!obj.download['hash-format'])obj.download['hash-format']='sha512';
   if(obj.download.url===undefined)obj.download.url='';
   if(obj.download.hash===undefined)obj.download.hash='';
  }
  proposalText=TOML.stringify(obj).trimEnd()+'\n';
 }catch{parseFailed=true;}
 const idx=parseToml(idxText,'index.toml');
 const entry=(idx.files||[]).find(item=>item.file===path);
 if(!entry)throw Error(path+' が index.toml に登録されていません。');
 state.integrityRepairPath=path;
 $('integrityRepairPath').textContent=path+(parseFailed?' · TOML 構文エラーがあります。内容を直接編集して正しい TOML に修正してください。':' · metafile / side の既定値を提案しています。ダウンロード情報は正しい値を入力してください。');
 $('integrityRepairEditor').value=proposalText;
 status('integrityRepairStatus','修正案を編集し、内容を確認してください。','');
 $('integrityRepairDialog').showModal();
}
async function applyIntegrityRepair(){
 const path=state.integrityRepairPath;
 if(!path)throw Error('修正対象のファイルが選択されていません。');
 const proposed=$('integrityRepairEditor').value;
 const obj=parseToml(proposed,path);
 if(!['client','server','both'].includes(String(obj.side||'').toLowerCase()))throw Error('side は client / server / both のいずれかを指定してください。');
 const download=obj.download;
 if(!download||typeof download.url!=='string'||!/^https?:\/\//i.test(download.url.trim()))throw Error('download.url に http:// または https:// から始まる URL を入力してください。');
 if(!String(download['hash-format']||'').trim()||!String(download.hash||'').trim())throw Error('download.hash-format と download.hash を入力してください。');
 const idxText=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;
 const packText=state.changes.get('pack.toml')?.text??state.files.get('pack.toml')?.text;
 if(!idxText||!packText)throw Error('pack.toml / index.toml がないため、関連ハッシュを更新できません。');
 const idx=parseToml(idxText,'index.toml'),pack=parseToml(packText,'pack.toml');
 if(String(pack.index?.file||'index.toml')!=='index.toml')throw Error('pack.toml が index.toml 以外を参照しているため、自動ハッシュ更新はできません。');
 const entry=(idx.files||[]).find(item=>item.file===path);
 if(!entry)throw Error('index.toml に修正対象の登録がありません。');
 entry.metafile=true;
 const format=String(entry['hash-format']||idx['hash-format']||'').toLowerCase();
 if(!format)throw Error('index.toml にメタデータ用の hash-format がありません。');
 const normalized=TOML.stringify(obj).trimEnd()+'\n';
 entry.hash=await digestHex(normalized,format);
 const nextIndex=TOML.stringify(idx).trimEnd()+'\n';
 const packFormat=String(pack.index?.['hash-format']||'').toLowerCase();
 if(!packFormat)throw Error('pack.toml の index.hash-format がありません。');
 pack.index.hash=await digestHex(nextIndex,packFormat);
 setChange(path,normalized);
 setChange('index.toml',nextIndex,{indexable:false});
 setChange('pack.toml',TOML.stringify(pack).trimEnd()+'\n',{indexable:false});
 $('integrityRepairDialog').close();
 state.integrityRepairPath=null;
 status('integrityStatus',path+' の修正案を変更予定に追加しました。再検証してからコミットしてください。','ok');
}
async function initializePackwiz(){
 assertConnected();if(state.files.has('pack.toml')||state.changes.has('pack.toml')){status('initializeStatus','pack.toml が既に存在するため初期化を中止しました。','error');return;}
 try{
  const name=$('initPackName').value.trim(),author=$('initPackAuthor').value.trim(),version=$('initPackVersion').value.trim(),minecraft=$('initMcVersion').value,loader=$('initLoader').value,loaderVersion=$('initLoaderVersion').value.trim();
  if(!name||!author||!version||!minecraft||!loader||!loaderVersion)throw Error('すべての初期設定項目を入力してください。');if(loader==='forge'&&!/^\\d+(?:\\.\\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(loaderVersion))throw Error('Forge バージョンは 47.4.0 のような形式で入力してください。');
  let indexText="hash-format = \"sha256\"\nfiles = []\n";
  if(state.files.has('index.toml')){const existing=parseToml(state.files.get('index.toml').text,'index.toml');if(existing.files===undefined)existing.files=[];if(!Array.isArray(existing.files))throw Error('既存の index.toml の files が配列ではありません。上書きを防ぐため初期化を中止しました。');existing['hash-format']=existing['hash-format']||'sha256';indexText=TOML.stringify(existing).trimEnd()+'\n';}
  const indexHash=await digestHex(indexText,'sha256');
  const pack={name,author,version,'pack-format':'packwiz:1.1.0',index:{file:'index.toml','hash-format':'sha256',hash:indexHash},versions:{minecraft,[loader]:loaderVersion}};
  const packText=TOML.stringify(pack).trimEnd()+'\n';
  setChange('index.toml',indexText,{indexable:false});setChange('pack.toml',packText,{indexable:false});state.constraints=getPackConstraints();state.packwizInitialized=true;$('initializePackPanel').hidden=true;$('integrityPanel').hidden=false;
  status('initializeStatus','Packwiz 初期化ファイルを変更予定に追加しました。差分を確認してコミットしてください。','ok');status('repoStatus','Packwiz 初期化を変更予定に追加しました。まだ GitHub には書き込まれていません。','ok');
 }catch(e){status('initializeStatus',e.message,'error');}
}
async function refreshInitializationVersions(){
 const mc=await loadGameVersions();$('initMcVersion').replaceChildren(...mc.map(v=>new Option(v,v)));const selected=$('initMcVersion').value||mc[0]||'';$('initMcVersion').value=selected;await refreshInitializationLoaderVersions();
}
async function refreshInitializationLoaderVersions(){
 const loader=$('initLoader').value,minecraft=$('initMcVersion').value,list=$('initLoaderVersions'),input=$('initLoaderVersion');
 list.replaceChildren();input.value='';
 if(loader==='forge'){input.placeholder='Forge version (例: 47.4.0) を入力';return;}
 const versions=await loadLoaderVersions(loader,minecraft);list.replaceChildren(...versions.map(v=>{const o=document.createElement('option');o.value=v;return o;}));
 input.placeholder=versions.length?'一覧から選択または手動入力':'候補なし（手動入力）';
}

async function loadTomlFile(path){
 if(!state.files.has(path)||typeof state.files.get(path)?.text!=='string'){
  const c=await getContent(path);state.files.set(path,c);state.original.set(path,c.text);
 }
 $('tomlEditor').value=state.changes.get(path)?.text??state.files.get(path).text;
}

function indexObject(){const raw=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;if(!raw)throw Error('index.toml がありません。');return parseToml(raw,'index.toml');}
function serializeIndex(idx){return TOML.stringify(idx).trimEnd()+'\n';}
async function stagePackIndex(){
 const idxText=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;if(!idxText)throw Error('index.toml がありません。');const idx=parseToml(idxText,'index.toml');idx.files=idx.files||[];
 for(const [path,c] of state.changes){if(path==='pack.toml'||path==='index.toml')continue;if(c.deleted){idx.files=idx.files.filter(x=>x.file!==path);continue;}if(!c.indexable&&!path.endsWith('.pw.toml'))continue;
  const isMeta=path.endsWith('.pw.toml');const hash=c.indexHash||(c.base64?null:await sha256(c.text??''));if(!hash)throw Error(`${path} のハッシュを生成できません。`);let entry=idx.files.find(x=>x.file===path);if(!entry){entry={file:path};idx.files.push(entry);}entry['hash-format']='sha256';entry.hash=hash;if(isMeta)entry.metafile=true;else delete entry.metafile;
 }
 const text=serializeIndex(idx);setChange('index.toml',text,{indexable:false});
 if(state.files.has('pack.toml')||state.changes.has('pack.toml')){const p=parseToml(state.changes.get('pack.toml')?.text??state.files.get('pack.toml').text,'pack.toml');p.index=p.index||{};p.index.file='index.toml';p.index['hash-format']='sha256';p.index.hash=await sha256(text);setChange('pack.toml',TOML.stringify(p).trimEnd()+'\n',{indexable:false});}
}
function fileNameSafe(s){return s.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,100)||'mod';}
async function searchMods(){const q=$('query').value.trim();if(!q){status('searchStatus','検索語を入力してください。','error');return;}status('searchStatus','pack.toml の対象バージョンに対応する Mod を検索中…');$('results').innerHTML='';try{const c=getPackConstraints();state.constraints=c;$('mcVersion').value=c.minecraft;$('loader').value=c.loader;const forgeOption=$('loader').querySelector('option[value="forge"]');if(forgeOption)forgeOption.textContent=c.connectorEnabled?'Forge + Fabric（Sinytra Connector 検出）':'Forge';const facets=[[`versions:${c.minecraft}`]];const loaderFacets=(c.acceptedLoaders||[c.loader]).map(l=>`categories:${l}`);const params=new URLSearchParams({query:q,limit:'20',index:'relevance',facets:JSON.stringify([...facets,loaderFacets])});const r=await fetch(`https://api.modrinth.com/v2/search?${params}`);if(!r.ok)throw Error(`Modrinth API error: ${r.status}`);const data=await r.json();state.search=data.hits||[];renderSearch();status('searchStatus',`${state.search.length} 件を表示。検索ローダー: ${(c.acceptedLoaders||[c.loader]).join(', ')}${c.connectorEnabled?'（Sinytra Connector を検出したため Fabric Mod も対象）':''}。追加時には配布バージョンの互換性を再検証します。`,'ok');}catch(e){state.search=[];renderSearch();status('searchStatus',e.message,'error');}}
function renderSearch(){
 const el=$('results');el.innerHTML='';
 if(!state.search.length){el.innerHTML='<p class="hint">検索結果はありません。</p>';return;}
 for(const hit of state.search){
  const row=document.createElement('article');row.className='result result-rich mod-candidate';
  const icon=hit.icon_url?'<img class="result-icon" src="'+esc(hit.icon_url)+'" alt="" loading="lazy" referrerpolicy="no-referrer">':'<div class="result-icon result-icon-placeholder" aria-hidden="true">MOD</div>';
  const categories=(hit.display_categories||hit.categories||[]).slice(0,8);
  const modified=hit.date_modified?new Date(hit.date_modified).toLocaleDateString():'不明';
  const created=hit.date_created?new Date(hit.date_created).toLocaleDateString():'不明';
  const type=hit.project_type||'不明';
  const license=typeof hit.license==='string'?hit.license:(hit.license?.id||hit.license?.name||'不明');
  const versions=Array.isArray(hit.versions)?hit.versions:[];
  const shownVersions=versions.slice(0,10);
  const versionText=shownVersions.length?shownVersions.join(', ')+(versions.length>shownVersions.length?' ほか '+(versions.length-shownVersions.length)+' 件':''):'検索結果に記載なし';
  const loaderNames=['fabric','forge','neoforge','quilt'];
  const loaders=(hit.categories||[]).filter(x=>loaderNames.includes(String(x).toLowerCase()));
  const meta=[
   '<span class="result-chip">作者: '+esc(hit.author||'不明')+'</span>',
   '<span class="result-chip">種別: '+esc(type)+'</span>',
   '<span class="result-chip">ライセンス: '+esc(license)+'</span>',
   '<span class="result-chip">更新: '+esc(modified)+'</span>',
   '<span class="result-chip">公開: '+esc(created)+'</span>'
  ].join('');
  const sides='<div class="result-sides"><span>Client <strong>'+esc(hit.client_side||'unknown')+'</strong></span><span>Server <strong>'+esc(hit.server_side||'unknown')+'</strong></span></div>';
  const tags=categories.length?categories.map(x=>'<span class="category-chip">'+esc(x)+'</span>').join(''):'<span class="hint">カテゴリ情報なし</span>';
  const loaderTags=loaders.length?loaders.map(x=>'<span class="category-chip loader-chip">'+esc(x)+'</span>').join(''):'<span class="hint">ローダー情報はバージョン選択時に再確認</span>';
  row.innerHTML='<div class="result-main">'+icon+'<div class="result-copy"><div class="result-title-line"><h3>'+esc(hit.title)+'</h3><span class="project-type">'+esc(type)+'</span></div><p class="result-slug">'+esc(hit.slug)+' · Project ID: '+esc(hit.project_id)+'</p><p class="result-description">'+esc(hit.description||'説明は登録されていません。')+'</p><div class="result-stats"><span><strong>'+Number(hit.downloads||0).toLocaleString()+'</strong> ダウンロード</span><span><strong>'+Number(hit.follows||0).toLocaleString()+'</strong> フォロワー</span></div><div class="result-meta-grid">'+meta+'</div><div class="candidate-version-info"><strong>対応 Minecraft バージョン</strong><p>'+esc(versionText)+'</p></div>'+sides+'<div class="candidate-provider-info"><div><strong>対応ローダー</strong><div class="result-categories">'+loaderTags+'</div></div><div><strong>カテゴリ</strong><div class="result-categories">'+tags+'</div></div></div></div></div><div class="result-actions"><button data-add="'+esc(hit.project_id)+'" class="primary">互換性を確認して追加</button></div>';
  el.append(row);
 }
 el.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>addMod(b.dataset.add));
}
async function fetchModrinthVersions(projectId){const c=getPackConstraints();const params=new URLSearchParams({game_versions:JSON.stringify([c.minecraft])});const loaders=c.acceptedLoaders||[c.loader];params.set('loaders',JSON.stringify([...new Set(loaders)]));const r=await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?${params}`);if(!r.ok)throw Error(`Modrinth versions API error: ${r.status}`);const versions=await r.json();return versions.filter(v=>versionCompatible(v,c));}
function chooseModrinthVersion(projectTitle,versions){
 return new Promise(resolve=>{
  const dialog=$('versionDialog'),select=$('versionChoice'),details=$('versionDetails');
  const optional=$('modOptional'),defaultEnabled=$('modDefault'),description=$('modOptionDescription');
  $('versionDialogProject').textContent=`${projectTitle} · 互換性確認済み ${versions.length} バージョン`;
  select.replaceChildren();
  for(const v of versions){const option=new Option(`${versionLabel(v)} · ${v.version_type||'release'}${v.featured?' · featured':''}`,v.id);select.add(option);}
  // Reset option controls for every new Mod. A required mod has no default flag.
  optional.checked=false;defaultEnabled.checked=true;defaultEnabled.disabled=true;description.value='';
  const onOptionalChange=()=>{defaultEnabled.disabled=!optional.checked;};
  optional.addEventListener('change',onOptionalChange);
  const renderDetails=()=>{const v=versions.find(x=>x.id===select.value);if(!v){details.textContent='バージョン情報がありません。';return;}const file=v.files?.find(f=>f.primary)||v.files?.[0];const date=v.date_published?new Date(v.date_published).toLocaleString():'不明';details.innerHTML=`<p><strong>バージョン:</strong> ${esc(versionLabel(v))}</p><p><strong>配布種別:</strong> ${esc(v.version_type||'不明')}${v.featured?' · おすすめ':''}</p><p><strong>公開日時:</strong> ${esc(date)}</p><p><strong>Minecraft:</strong> ${esc((v.game_versions||[]).join(', ')||'不明')}</p><p><strong>ローダー:</strong> ${esc((v.loaders||[]).join(', ')||'不明')}</p><p><strong>配布ファイル:</strong> ${esc(file?.filename||'ファイルなし')}</p><p><strong>対応ファイル数:</strong> ${(v.files||[]).length}</p>`;};
  let settled=false;const finish=value=>{if(settled)return;settled=true;dialog.close();dialog.removeEventListener('close',onClose);select.removeEventListener('change',renderDetails);optional.removeEventListener('change',onOptionalChange);resolve(value);};const onClose=()=>finish(null);
  $('confirmVersion').onclick=()=>{const version=versions.find(x=>x.id===select.value)||null;if(!version){finish(null);return;}finish({version,option:{optional:optional.checked,default:optional.checked?defaultEnabled.checked:undefined,description:description.value.trim()}});};
  $('cancelVersion').onclick=()=>finish(null);dialog.addEventListener('close',onClose,{once:true});select.addEventListener('change',renderDetails);select.value=versions[0]?.id||'';renderDetails();
  if(typeof dialog.showModal==='function')dialog.showModal();else{const answer=window.prompt(`バージョン番号を入力してください:\n${versions.map((v,i)=>`${i+1}. ${versionLabel(v)}`).join('\n')}`,'1');const n=Number(answer);const version=Number.isInteger(n)&&n>=1&&n<=versions.length?versions[n-1]:null;finish(version?{version,option:{optional:false,description:''}}:null);}
 });
}
function resolvePackwizSide(project){
 const client=String(project?.client_side||'unknown').toLowerCase();
 const server=String(project?.server_side||'unknown').toLowerCase();
 if(client==='required'&&server==='unsupported')return 'client';
 if(server==='required'&&client==='unsupported')return 'server';
 if(client==='unsupported'&&server!=='unsupported')return 'server';
 if(server==='unsupported'&&client!=='unsupported')return 'client';
 return 'both';
}
async function addMod(projectId,existingPath=null){assertConnected();status('searchStatus','pack.toml に対応する Modrinth バージョンを取得・検証中…');try{const versions=await fetchModrinthVersions(projectId);const usable=versions.filter(v=>(v.files||[]).some(f=>f.primary&&f.url&&f.filename&&hashInfo(f))||(v.files||[]).some(f=>f.url&&f.filename&&hashInfo(f)));if(!usable.length)throw Error('pack.toml の Minecraft バージョンと Mod Loader の両方に対応し、必要な配布ファイル情報を持つバージョンがありません。変更予定には追加しません。');const project=state.search.find(x=>x.project_id===projectId);let title=project?.title||project?.slug;if(!title){const pr=await fetch(`https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}`);if(pr.ok)title=(await pr.json()).slug;}title=title||projectId;const selection=await chooseModrinthVersion(title,usable);if(!selection){status('searchStatus',`${title}: バージョン選択をキャンセルしました。変更予定には追加していません。`);return;}const v=selection.version;const optionSettings=selection.option;const constraints=getPackConstraints();if(!versionCompatible(v,constraints))throw Error('追加直前の互換性検証に失敗しました。追加を拒否しました。');const file=v.files.find(f=>f.primary&&f.url&&f.filename&&hashInfo(f))||v.files.find(f=>f.url&&f.filename&&hashInfo(f));if(!file)throw Error('選択したバージョンに利用可能な配布ファイルまたはハッシュがありません。');const path=existingPath||`mods/${fileNameSafe(title)}.pw.toml`;const hash=hashInfo(file);const meta={name:title,filename:file.filename,side:resolvePackwizSide(project),download:{url:file.url,'hash-format':hash.format,hash:hash.hash},update:{modrinth:{'mod-id':projectId,version:v.id}}};
// Serialize [option] explicitly instead of relying on the TOML serializer's
// nested-table ordering/handling. This guarantees a real [option] table in
// the generated .pw.toml whenever any option setting was supplied.
let metaText=TOML.stringify(meta).trimEnd();
if(optionSettings.optional||optionSettings.description){
 const optionTable={optional:!!optionSettings.optional};
 if(optionSettings.optional)optionTable.default=!!optionSettings.default;
 if(optionSettings.description)optionTable.description=optionSettings.description;
 metaText+='\n\n[option]\n'+TOML.stringify(optionTable).trimEnd();
}
// Validate the exact output before staging it, and ensure the parsed values
// survived serialization.
const verifiedMeta=parseToml(metaText+'\n',path);
if(optionSettings.optional&&verifiedMeta.option?.optional!==true)throw Error('option.optional を .pw.toml に書き込めませんでした。');
if(optionSettings.optional&&verifiedMeta.option?.default!==!!optionSettings.default)throw Error('option.default を .pw.toml に書き込めませんでした。');
if(optionSettings.description&&verifiedMeta.option?.description!==optionSettings.description)throw Error('option.description を .pw.toml に書き込めませんでした。');
setChange(path,metaText+'\n',{indexable:true});await stagePackIndex();await refreshModViewFromChanges();status('searchStatus',`${title} ${versionLabel(v)} を互換性確認済みとして変更予定に追加しました。`,'ok');}catch(e){status('searchStatus',e.message,'error');}}


function cfManualHashValid(format,hash){const lengths={sha256:64,sha512:128,sha1:40,md5:32};if(format==='murmur2')return /^[0-9]+$/.test(hash);return new RegExp('^[a-f0-9]{'+lengths[format]+'}$','i').test(hash);}
async function cfAddById(){try{assertConnected();const modId=Number($('cfModId').value.trim()),fileId=Number($('cfFileId').value.trim());const name=$('cfModName').value.trim();const rawUrl=$('cfManualUrl').value.trim(),filename=$('cfManualFilename').value.trim(),format=$('cfManualHashFormat').value,hash=$('cfManualHash').value.trim().toLowerCase();if(!Number.isSafeInteger(modId)||modId<=0||!Number.isSafeInteger(fileId)||fileId<=0)throw Error('Mod IDとFile IDは正の整数で入力してください。');const url=new URL(rawUrl);if(!['https:','http:'].includes(url.protocol))throw Error('ダウンロードURLはHTTPまたはHTTPSにしてください。');if(!filename||filename.includes('/')||filename.includes('\\')||filename==='.'||filename==='..')throw Error('ファイル名を正しく入力してください。');if(!cfManualHashValid(format,hash))throw Error('ハッシュ値の形式または桁数が正しくありません。');const modName=name||filename.replace(/\.[^.]+$/,'');const path='mods/'+fileNameSafe(modName)+'-'+modId+'.pw.toml';if(state.files.has(path)||state.changes.has(path))throw Error(path+' は既に存在します。');const meta={name:modName,filename,side:'both',download:{url:url.href,'hash-format':format,hash},update:{curseforge:{'project-id':modId,'file-id':fileId}}};const textOut=TOML.stringify(meta).trimEnd()+'\n';parseToml(textOut,path);setChange(path,textOut,{indexable:true});await stagePackIndex();await refreshModViewFromChanges();status('cfIdStatus',modName+' を登録しました。API照会・互換性検査は行っていません。','ok');}catch(e){status('cfIdStatus',e.message,'error');}}
async function refreshModViewFromChanges(){const idxText=state.changes.get('index.toml')?.text??state.files.get('index.toml')?.text;if(!idxText)return;const idx=parseToml(idxText,'index.toml');const merged=new Map(state.files);for(const [path,c] of state.changes){if(c.deleted)merged.delete(path);else merged.set(path,{text:c.text,sha:c.sha,binary:!!c.base64});}state.mods=[];for(const ent of idx.files||[]){const path=String(ent.file||''),c=merged.get(path),isMeta=ent.metafile===true&&path.endsWith('.pw.toml');let obj=null,projectId=null,curseforgeId=null,name=path.split('/').pop();if(isMeta&&c?.text){try{obj=parseToml(c.text,path);name=obj.name||name.replace('.pw.toml','');projectId=obj.update?.modrinth?.['mod-id']||null;curseforgeId=obj.update?.curseforge?.['project-id']||null;}catch{}}state.mods.push({path,name,projectId,curseforgeId,obj,entry:ent,isMeta,isBinary:/\.(jar|zip|png|jpg|jpeg|webp|ogg|mp3|pdf|dat|nbt)$/i.test(path)});}renderMods();}
async function removeSelected(){
 assertConnected();
 const paths=[...$('modList').querySelectorAll('input[type=checkbox]:checked')].map(x=>x.value);
 if(!paths.length){status('repoStatus','削除するファイルを選択してください。','error');return;}
 if(!confirm(`選択した ${paths.length} 件をリポジトリから削除予定にしますか？ Packwiz 登録ファイルは index.toml からも解除されます。`))return;
 try{
  const hasIndex=state.files.has('index.toml')||state.changes.has('index.toml');
  if(hasIndex){const idx=indexObject();idx.files=(idx.files||[]).filter(e=>!paths.includes(e.file));setChange('index.toml',serializeIndex(idx),{indexable:false});}
  for(const path of paths)state.changes.set(path,{text:'',sha:state.files.get(path)?.sha||null,original:state.original.get(path)??null,deleted:true,indexable:false});
  if(hasIndex)await stagePackIndex();
  await refreshModViewFromChanges();renderMods();renderChanges();
  status('repoStatus',`${paths.length} 件を削除予定にしました。${hasIndex?' Packwiz 登録も解除されます。':''} コミット時にリポジトリから削除されます。`,'ok');
 }catch(e){status('repoStatus',e.message,'error');}
}
async function getVersionInfo(versionId){if(!versionId)return null;const r=await fetch(`https://api.modrinth.com/v2/version/${encodeURIComponent(versionId)}`);if(!r.ok)return null;return r.json();}
function versionLabel(v){if(!v)return '不明';return `${v.version_number||v.name||v.id}${v.name&&v.version_number&&v.name!==v.version_number?' ('+v.name+')':''}`;}
function renderUpdateCandidates(){const el=$('updateCandidates');el.innerHTML='';if(!state.updateCandidates.length){el.innerHTML='<p class="hint">確認待ちの更新候補はありません。</p>';return;}for(const c of state.updateCandidates){const row=document.createElement('article');row.className='update-row';row.innerHTML=`<div><h4>${esc(c.name)}</h4><div class="update-versions"><div class="version-box"><small>現在のバージョン</small><strong>${esc(versionLabel(c.currentVersion))}</strong></div><span aria-hidden="true">→</span><div class="version-box"><small>更新先</small><strong>${esc(versionLabel(c.nextVersion))}</strong></div></div><p class="hint">${esc(c.path)} · ${esc(c.nextFile.filename)} · ${esc(c.nextVersion.date_published||'')}</p><p class="compatibility-ok">互換性確認済み: Minecraft ${esc(c.minecraft)} / ${esc(c.loader)}</p></div><div class="update-actions"><button data-accept-update="${esc(c.key)}">変更予定に追加</button><button class="secondary" data-reject-update="${esc(c.key)}">却下</button></div>`;el.append(row);}el.querySelectorAll('[data-accept-update]').forEach(b=>b.onclick=()=>acceptUpdate(b.dataset.acceptUpdate));el.querySelectorAll('[data-reject-update]').forEach(b=>b.onclick=()=>{const c=state.updateCandidates.find(x=>x.key===b.dataset.rejectUpdate);state.updateCandidates=state.updateCandidates.filter(x=>x.key!==b.dataset.rejectUpdate);renderUpdateCandidates();status('searchStatus',`${c?.name||'更新候補'} を却下しました。変更予定には追加していません。`,'ok');});}

async function acceptUpdate(key){const c=state.updateCandidates.find(x=>x.key===key);if(!c)return;try{const constraints=getPackConstraints();if(!versionCompatible(c.nextVersion,constraints))throw Error('追加直前の互換性再検証に失敗しました。更新は拒否されました。');const old=c.obj;const hash=hashInfo(c.nextFile);if(!hash)throw Error('更新先の配布ファイルに対応するハッシュがありません。更新を拒否しました。');const meta={...old,name:old.name||c.name,filename:c.nextFile.filename,download:{...(old.download||{}),url:c.nextFile.url,'hash-format':hash.format,hash:hash.hash},update:{...(old.update||{}),modrinth:{...(old.update?.modrinth||{}),'mod-id':c.projectId,version:c.nextVersion.id}}};setChange(c.path,TOML.stringify(meta).trimEnd()+'\\n',{indexable:true});await stagePackIndex();await refreshModViewFromChanges();state.updateCandidates=state.updateCandidates.filter(x=>x.key!==key);renderUpdateCandidates();status('searchStatus',c.name+': '+versionLabel(c.currentVersion)+' → '+versionLabel(c.nextVersion)+' を互換性確認後に変更予定へ追加しました。','ok');}catch(e){status('searchStatus','更新を追加できませんでした: '+e.message,'error');}}
async function updateAll(){assertConnected();const checked=[...$('modList').querySelectorAll('input[type=checkbox]:checked')].map(x=>x.value);if(!checked.length){status('searchStatus','更新確認したい Mod にチェックを入れてください。','error');return;}let constraints;try{constraints=getPackConstraints();}catch(e){status('searchStatus',e.message,'error');return;}const mods=state.mods.filter(m=>checked.includes(m.path)&&m.projectId&&m.obj?.update?.modrinth?.version);if(!mods.length){status('searchStatus','選択したファイルに Modrinth の更新情報を持つ .pw.toml がありません。CurseForgeの更新確認はPackwiz本体側で行ってください。','error');return;}state.updateCandidates=[];renderUpdateCandidates();let found=0,skipped=0;status('searchStatus','選択した '+mods.length+' 件について互換性を検証中…');for(const m of mods){try{const currentId=m.obj.update.modrinth.version;const currentVersion=(await getVersionInfo(currentId))||{version_number:m.obj.filename||currentId};const versions=await fetchModrinthVersions(m.projectId);const v=versions.find(x=>(x.files||[]).some(f=>f.primary))||versions.find(x=>(x.files||[]).length);if(!v||v.id===currentId)continue;if(!versionCompatible(v,constraints)){skipped++;continue;}const nextFile=v.files.find(f=>f.primary)||v.files[0];if(!nextFile?.url||!nextFile?.filename||!hashInfo(nextFile)){skipped++;continue;}state.updateCandidates.push({key:m.path+'::'+v.id,provider:'modrinth',path:m.path,name:m.name,projectId:m.projectId,obj:m.obj,currentVersion,nextVersion:v,nextFile,minecraft:constraints.minecraft,loader:constraints.loader});found++;renderUpdateCandidates();}catch(e){console.warn('Update check failed',m.path,e);skipped++;}}status('searchStatus','選択 '+mods.length+' 件を確認。互換性確認済み候補 '+found+' 件'+(skipped?'、互換性または情報不足で除外 '+skipped+' 件':'')+'。候補は承認するまで変更予定に入りません。','ok');}
async function loadToml(){assertConnected();const path=$('tomlFile').value;if($('tomlMode').value==='new'){$('tomlEditor').value='';return;}try{await loadTomlFile(path);status('repoStatus',`${path} を読み込みました。`,'ok');}catch(e){status('repoStatus',e.message,'error');}}
function stageToml(){const path=$('tomlFile').value;try{const value=$('tomlEditor').value;if(path.endsWith('.toml'))parseToml(value,path);else if(path.endsWith('.json'))JSON.parse(value);const idx=indexObject();const indexed=(idx.files||[]).some(e=>e.file===path);if(path!=='pack.toml'&&path!=='index.toml'&&!indexed)throw Error('index.toml に登録されていないファイルです。先にファイルを登録してください。');setChange(path,value.endsWith('\n')?value:value+'\n',{indexable:indexed&&path!=='pack.toml'&&path!=='index.toml'});if(path==='index.toml'||indexed)stagePackIndex();status('repoStatus',`${path} の編集内容を変更一覧へ追加しました。`,'ok');}catch(e){status('repoStatus',e.message,'error');}}
function showDiff(){const pre=$('diffView');pre.hidden=false;let out='';for(const [path,c] of state.changes){const old=c.original||'';const next=c.deleted?'[DELETE FILE]\n':c.base64?`[BINARY FILE: ${c.filename||path}, ${c.size||0} bytes, base64 payload omitted from text diff]\n`:String(c.text??'');out+=`===== ${path} =====\n`;if(old===next){out+='(変更なし)\n';continue;}const a=old.split('\n'),b=next.split('\n');out+='--- original\n+++ proposed\n';for(const line of a)out+='- '+line+'\n';for(const line of b)out+='+ '+line+'\n';out+='\n';}pre.textContent=out||'変更はありません。';}
async function commitChanges(){assertConnected();if(!state.changes.size){status('commitStatus','コミットする変更がありません。','error');return;}const msg=$('commitMessage').value.trim();if(!msg){status('commitStatus','コミットメッセージを入力してください。','error');return;}if(!confirm(`${state.changes.size} ファイルの変更を ${$('owner').value}/${$('repo').value} の ${$('branch').value} にコミットしますか？`))return;const btn=$('commit');btn.disabled=true;status('commitStatus','コミット処理中…');try{const owner=encodeURIComponent($('owner').value.trim()),repo=encodeURIComponent($('repo').value.trim()),branch=encodeURIComponent($('branch').value.trim()||'main');const ref=await gh(`/repos/${owner}/${repo}/git/ref/heads/${branch}`);const base=await gh(`/repos/${owner}/${repo}/git/commits/${ref.object.sha}`);const tree=[];for(const [path,c] of state.changes){if(c.deleted){tree.push({path,mode:'100644',type:'blob',sha:null});continue;}if(c.base64){const blob=await gh(`/repos/${owner}/${repo}/git/blobs`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:c.base64,encoding:'base64'})});tree.push({path,mode:'100644',type:'blob',sha:blob.sha});}else{tree.push({path,mode:'100644',type:'blob',content:c.text});}}const newTree=await gh(`/repos/${owner}/${repo}/git/trees`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({base_tree:base.tree.sha,tree})});const commit=await gh(`/repos/${owner}/${repo}/git/commits`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:msg,tree:newTree.sha,parents:[ref.object.sha]})});await gh(`/repos/${owner}/${repo}/git/refs/heads/${branch}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha:commit.sha,force:false})});const commitStatus=$('commitStatus');commitStatus.className='status ok commit-result';commitStatus.replaceChildren(document.createTextNode('コミット成功: '+commit.sha.slice(0,7)+' '));if(commit.html_url){const link=document.createElement('a');link.href=commit.html_url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='コミットを開く';link.className='commit-link';commitStatus.append(link);}await loadRepo();$('diffView').hidden=true;}catch(e){status('commitStatus',`コミットに失敗しました: ${e.message}\nブランチの更新が競合した可能性があります。再読み込みして差分を確認してください。`,'error');}finally{btn.disabled=false;}}
function safeRepoPath(path){const p=path.replace(/\\/g,'/').replace(/^\/+|\/+$/g,'');if(!p||p.split('/').some(x=>!x||x==='.'||x==='..')||/[\u0000-\u001f]/.test(p))throw Error('保存先パスが不正です。絶対パスや .. は使用できません。');return p;}
function bytesToBase64(bytes){let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);}
async function uploadFiles(){assertConnected();const files=[...$('uploadFiles').files];if(!files.length){status('uploadStatus','追加するファイルを選択してください。','error');return;}const dir=$('uploadDir').value.trim().replace(/\\/g,'/').replace(/^\/+|\/+$/g,'');try{if(files.some(f=>/\.jar$/i.test(f.name))&&!$('confirmJarCompat').checked)throw Error('Modrinth 外の JAR は互換性を自動確認できません。Minecraft バージョンと Mod Loader への対応を確認してからチェックを入れてください。');for(const file of files)if(file.size>25*1024*1024)throw Error(`${file.name} は25 MiBを超えています。静的ブラウザー管理では大容量ファイルのアップロードを制限しています。`);const idx=indexObject();const paths=files.map(f=>safeRepoPath(dir?`${dir}/${f.name}`:f.name));for(const path of paths)if((idx.files||[]).some(e=>e.file===path)||state.changes.has(path))throw Error(`${path} は既に index.toml または変更予定に存在します。上書きは行いません。`);let count=0;for(let i=0;i<files.length;i++){const file=files[i];const path=paths[i];const bytes=new Uint8Array(await file.arrayBuffer());const base64=bytesToBase64(bytes);const digest=await crypto.subtle.digest('SHA-256',bytes);const hash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');state.changes.set(path,{text:null,base64,indexable:true,indexHash:hash,sha:null,original:null,filename:file.name,size:file.size});idx.files.push({file:path,'hash-format':'sha256',hash});count++;}
 setChange('index.toml',serializeIndex(idx),{indexable:false});await stagePackIndex();await refreshModViewFromChanges();renderChanges();status('uploadStatus',`${count} 件を追加予定にしました。index.toml のハッシュを生成済みです。コミット前に差分を確認してください。`,'ok');$('uploadFiles').value='';$('confirmJarCompat').checked=false;}catch(e){status('uploadStatus',e.message,'error');}}
async function connect(){const token=$('token').value.trim(),owner=$('owner').value.trim(),repo=$('repo').value.trim(),branch=$('branch').value.trim()||'main';if(!token||!owner||!repo){status('repoStatus','PAT、所有者、リポジトリを入力してください。','error');return;}const btn=$('connect');btn.disabled=true;state.token=token;showBusy('GitHub リポジトリへ接続中');try{updateBusy(3,'GitHub 認証を確認しています…','認証');const r=await fetch(`${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,{headers:headers()});const d=await r.json();if(!r.ok)throw Error(d.message||`GitHub API error ${r.status}`);state.connected=true;state.repoMeta=d;$('authState').textContent='GitHub 接続済み';$('authState').style.borderColor='#238636';updateBusy(5,'リポジトリ情報を取得しました。ファイルを読み込みます…','接続');await loadRepo();updateBusy(100,'リポジトリの読み込みが完了しました。','完了');if(!$('initializePackPanel').hidden)refreshInitializationVersions().catch(e=>status('initializeStatus','初期化用バージョン一覧を取得できません: '+e.message,'error'));refreshVersionSelectors().catch(versionError=>status('versionConfigStatus','バージョン一覧を取得できませんでした: '+versionError.message,'error'));}catch(e){state.connected=false;status('repoStatus',e.message,'error');$('authState').textContent='接続失敗';}finally{hideBusy();btn.disabled=false;}}
function disconnect(){state.token='';state.connected=false;state.repoTree=[];state.expandedFolders.clear();state.files.clear();state.original.clear();state.changes.clear();state.mods=[];state.updateCandidates=[];renderUpdateCandidates();$('token').value='';$('authState').textContent='未接続';$('modList').innerHTML='<p class="hint">先に GitHub リポジトリへ接続してください。</p>';renderChanges();status('repoStatus','切断しました。メモリ上のトークンを破棄しました。','ok');}

const dashboardViews={
 dashboard:{title:'概要・接続',description:'GitHub リポジトリへの接続とパックの状態を管理します。'},
 mods:{title:'Mod の追加',description:'Modrinth の候補を比較し、CurseForge の ID 登録や更新候補の確認を行います。'},
 files:{title:'ファイル管理',description:'index.toml に登録されたファイルの確認、絞り込み、追加、削除を行います。'},
 integrity:{title:'整合性検証',description:'Packwiz の設定・参照・ハッシュと Modrinth の互換性情報を検証します。'},
 editor:{title:'TOML / テキスト編集',description:'pack.toml / index.toml / 登録済みファイルを編集します。'},
 changes:{title:'変更・コミット',description:'変更内容と差分を確認し、GitHub ブランチへコミットします。'}
};
function setDashboardView(view){
 if(!dashboardViews[view])return;
 document.querySelectorAll('[data-view]').forEach(el=>el.classList.toggle('view-inactive',el.dataset.view!==view));
 document.querySelectorAll('[data-view-target]').forEach(button=>{
  const active=button.dataset.viewTarget===view;
  button.classList.toggle('active',active);
  button.setAttribute('aria-current',active?'page':'false');
 });
 $('viewTitle').textContent=dashboardViews[view].title;
 $('viewDescription').textContent=dashboardViews[view].description;
}
document.querySelectorAll('[data-view-target]').forEach(button=>button.addEventListener('click',()=>setDashboardView(button.dataset.viewTarget)));
setDashboardView('dashboard');

$('uploadButton').onclick=uploadFiles;$('validateIntegrity').onclick=async()=>{showBusy('Packwiz 整合性を検証中');try{await validatePackIntegrity();}catch(e){status('integrityStatus',e.message,'error');}finally{hideBusy();}};$('busyDialog').addEventListener('cancel',event=>event.preventDefault());$('cancelIntegrityRepair').onclick=()=>$('integrityRepairDialog').close();$('applyIntegrityRepair').onclick=()=>applyIntegrityRepair().catch(e=>status('integrityRepairStatus',e.message,'error'));$('initializePack').onclick=initializePackwiz;$('initLoader').addEventListener('change',()=>refreshInitializationLoaderVersions().catch(e=>status('initializeStatus',e.message,'error')));$('initMcVersion').addEventListener('change',()=>refreshInitializationLoaderVersions().catch(e=>status('initializeStatus',e.message,'error')));$('fileFilter').addEventListener('input',()=>{state.fileLimit=80;renderMods();});$('sideFilter').addEventListener('change',()=>{state.fileLimit=80;renderMods();});$('optionalFilter').addEventListener('change',()=>{state.fileLimit=80;renderMods();});$('showMoreFiles').onclick=()=>{state.fileLimit+=80;renderMods();};$('refreshVersionCatalog').onclick=()=>refreshVersionSelectors().catch(e=>status('versionConfigStatus',e.message,'error'));$('loader').addEventListener('change',()=>refreshVersionSelectors().catch(e=>status('versionConfigStatus',e.message,'error')));$('mcVersion').addEventListener('change',()=>refreshVersionSelectors().catch(e=>status('versionConfigStatus',e.message,'error')));$('applyPackVersions').onclick=applyPackVersions;$('connect').onclick=connect;$('disconnect').onclick=disconnect;$('searchMods').onclick=searchMods;$('refreshMods').onclick=async()=>{showBusy('リポジトリを再読み込み中');try{await loadRepo();}catch(e){status('repoStatus',e.message,'error');}finally{hideBusy();}};$('removeSelected').onclick=removeSelected;$('updateAll').onclick=updateAll;$('loadToml').onclick=loadToml;$('stageToml').onclick=stageToml;$('showDiff').onclick=showDiff;$('commit').onclick=commitChanges;
$('cfAddById').onclick=cfAddById;
window.addEventListener('pagehide',()=>{state.token='';});
