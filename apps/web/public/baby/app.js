/* Baby Shoot app. One page; every screen and sheet is a history entry so the phone's back button works.
   Talks to /api/b/* with the signed-in user's token. Photos are fetched as blobs so they never sit at a public URL. */
'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const FAMS=['All','Indian','Classic','Floral','Minimal','Playful','Fine art','Sky'];
const AGES=[['u2','Under 2 weeks'],['2-4','2 to 4 weeks'],['1-2','1 to 2 months'],['2+','Over 2 months']];
const SEXES=[['boy','Boy'],['girl','Girl'],['','Rather not say']];
const AGE_TXT={'u2':'under 2 weeks','2-4':'2 to 4 weeks','1-2':'1 to 2 months','2+':'over 2 months'};
const AR={'4:5':'4/5','1:1':'1/1','9:16':'9/16'}, SHAPE_NAME={'4:5':'Post · 4:5','1:1':'Square · 1:1','9:16':'Story · 9:16'};
const SHAPES=[['4:5','Post',[18,22]],['1:1','Square',[20,20]],['9:16','Story',[14,25]]];
const CAM={overhead:'From above',eye:'At eye level',close:'Close-up',side:'From the side',three:'Three-quarter'};
const S={cfg:null,sb:null,token:null,email:'',me:null,baby:{name:'',age:'',sex:''},refs:[],thumbs:{},uploading:0,bad:null,mode:'one',pick:null,count:8,mix:[],fam:'All',shape:'4:5',
  balance:0,freeLeft:false,packs:[],orders:[],shoots:[],after:null,view:null,back:'studio',prefs:{shape:'4:5',theme:'light',notify:true,keep:true},nudged:false,watch:new Set()};
/* The packs come from the server. This copy only shows if they haven't loaded yet. BASE is what each pack held before the free photos. */
const PACKS0=[{code:'baby_1',name:'Single',credits:1,price_minor:14900},{code:'baby_6',name:'Family',credits:8,price_minor:69900},{code:'baby_10',name:'Album',credits:15,price_minor:109900,badge:'Most popular'},{code:'baby_15',name:'Grand',credits:25,price_minor:149900,badge:'Best value'}];
const BASE={baby_6:6,baby_10:10,baby_15:15};
const packRows=()=>{const r=S.packs.filter(x=>/^baby_\d+$/.test(x.code)).sort((a,b)=>a.credits-b.credits);return r.length?r:PACKS0};
const COUNTS=()=>packRows().map(r=>r.credits).filter(n=>n>1);
const bonusOf=r=>Math.max(0,r.credits-(BASE[r.code]||r.credits));
const rupee=n=>'₹'+Number(n).toLocaleString('en-IN');
const byId=id=>THEMES.find(t=>t.id===id)||{id,name:'Studio set',fam:'',blurb:'',cam:'overhead'};
const NAME=()=>S.baby.name||'your baby';
const POS=cap=>S.baby.name?S.baby.name+"'s":(cap?"Your baby's":"your baby's");
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const store={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};

/* ---------- prices: what a shoot of n costs right now ---------- */
const packOf=n=>packRows().find(x=>x.credits===n);
function packFor(n){return (packOf(n)||{}).code||'baby_1'}
function priceRupees(n){const p=packOf(n);return p?Math.round(p.price_minor/100):n*149}
function covered(n){return S.balance>=n}
function tagOf(n){if(covered(n))return n===1&&S.freeLeft?'Free':(n===1?'1 of yours':`${n} of yours`);return rupee(priceRupees(n))}

/* ---------- server ---------- */
class ApiErr extends Error{constructor(m,status,code){super(m);this.status=status;this.code=code}}
/* The sign-in key is kept in memory. Asking the library each time can wait on a lock shared by every open tab. */
function withTimeout(p,ms){return Promise.race([p,new Promise(r=>setTimeout(()=>r(null),ms))])}
async function token(){if(!S.sb)return null;
  const exp=S.session?.expires_at?S.session.expires_at*1000:0;
  if(S.token&&exp-Date.now()>60000)return S.token;
  const res=await withTimeout(S.sb.auth.getSession(),8000);
  if(res&&res.data){S.session=res.data.session;S.token=res.data.session?.access_token||null}
  return S.token}
async function api(path,o={}){
  const t=await token();const h={'Authorization':'Bearer '+t};let body=o.form;
  if(o.body!==undefined){h['Content-Type']='application/json';body=JSON.stringify(o.body)}
  const ac=new AbortController();const tm=setTimeout(()=>ac.abort(),o.timeout||45000);
  let r;try{r=await fetch(path,{method:o.method||(body?'POST':'GET'),headers:h,body,signal:ac.signal})}catch(e){clearTimeout(tm);throw new ApiErr(e.name==='AbortError'?'That took too long. Please try again.':"Couldn't reach Baby Shoot. Check your internet and try again.",0,e.name==='AbortError'?'timeout':'offline')}
  clearTimeout(tm);
  const j=await r.json().catch(()=>({}));
  if(r.status===401){signedOut();throw new ApiErr('Please sign in again.',401)}
  if(!r.ok)throw new ApiErr(j.error||'Something went wrong. Please try again.',r.status,j.code);
  return j;
}
const blobCache=new Map();
async function blobUrl(path){if(blobCache.has(path))return blobCache.get(path);const p=(async()=>{const t=await token();const r=await fetch(path,{headers:{'Authorization':'Bearer '+t}});if(!r.ok)throw new Error('img '+r.status);return URL.createObjectURL(await r.blob())})();blobCache.set(path,p);p.catch(()=>blobCache.delete(path));return p}
/* the take is always named in the link, so a remade photo never comes back from an old cached copy */
const photoPath=(id,w,take)=>`/api/b/photo?id=${id}${w?'&w='+w:''}${take?'&take='+take:''}`;
const takeOf=p=>p.remade?(p.kept||'new'):'new';
function setImg(img,path){img.dataset.src=path;blobUrl(path).then(u=>{if(img.dataset.src===path)img.src=u}).catch(()=>{})}
/* finished photos come with signed CDN links (t = grid size, v = full view); fall back to the API only if a link is missing */
const purl=(p,size,take)=>{const u=p&&p.urls;const k=take||takeOf(p);const set=u&&(u[k]||u.new);return set?set[size]:null};
function showPhoto(img,p,size,take,fallbackW){const url=purl(p,size,take);if(!url){setImg(img,photoPath(p.id,fallbackW,take&&p.remade?take:null));return}
  img.dataset.src=url;let tries=0;img.onerror=()=>{if(img.dataset.src!==url||tries>=3)return;tries++;setTimeout(()=>{if(img.dataset.src===url)img.src=url+(url.includes('?')?'&':'?')+'r='+tries},900*tries)};img.src=url}

/* ---------- boot and sign-in ---------- */
async function boot(){
  {const q=new URLSearchParams(location.search),gq=q.get('gift'),cq=q.get('claim');if(gq||cq){if(gq)store.set('bs-giftbuy',gq);if(cq)store.set('bs-claim',cq);history.replaceState(null,'',location.pathname+location.hash)}}
  welcomeHint();
  try{if('serviceWorker' in navigator&&location.hostname!=='localhost')navigator.serviceWorker.register('/sw.js').catch(()=>{})}catch(e){}
  let cfg=null;for(let i=0;i<3&&!cfg;i++){try{const r=await fetch('/api/b/config');if(r.ok)cfg=await r.json()}catch(e){await sleep(800)}}
  if(!cfg){bootDone();show('welcome');toast("Couldn't reach Baby Shoot. Check your internet.");return}
  S.cfg=cfg;applyBusiness();
  S.sb=supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'bs-auth',lock:async(_n,_t,fn)=>await fn()}});
  S.sb.auth.onAuthStateChange((ev,session)=>{S.session=session;S.token=session?.access_token||null;if(ev==='SIGNED_IN'&&!S.me)load();if(ev==='SIGNED_OUT')signedOut()});
  await finishGoogle();
  const {data}=await S.sb.auth.getSession();
  if(location.search.includes('error_description')){const m=new URLSearchParams(location.search).get('error_description');history.replaceState(null,'','/app');toast(m||"Sign-in didn't work. Try again.")}
  if(data.session){await load()}else{bootDone();show('welcome')}
}
function bootDone(){const b=$('#boot');if(b){b.classList.add('off');setTimeout(()=>b.remove(),400)}}
let loading=null;
function load(){if(!loading)loading=doLoad().finally(()=>{loading=null});return loading}
async function doLoad(){
  try{
    const me=await api('/api/b/me');S.me=me;S.email=me.email||'';
    if(location.search.includes('code='))history.replaceState(null,'','/app'+location.hash);
    const p=me.profile||{};S.baby={name:p.baby_name||'',age:p.age_band||'',sex:p.sex||''};document.documentElement.dataset.sex=S.baby.sex==='boy'?'boy':'';
    S.prefs={...S.prefs,...(p.prefs||{})};applyTheme();renderPrefs();
    S.refs=me.refs||[];S.packs=me.packs||[];S.orders=me.orders||[];S.shoots=me.shoots||[];
    if(!COUNTS().includes(S.count))S.count=COUNTS()[0];renderCounts();setBalance(me.balance,p);
    renderChips();renderGrid();renderShoots();sync();bootDone();
    S.shoots.filter(s=>s.status==='running').forEach(s=>watchShoot(s.id));
    if(S.freeLeft&&!store.get('bs-freehint:'+S.email)){store.set('bs-freehint:'+S.email,'1');setTimeout(()=>toast('Your first photo is free. Pick any set.'),900)}
    const start=(location.hash||'').slice(1);
    const giftIntent=store.get('bs-claim')||store.get('bs-giftbuy');
    if(!giftIntent&&!p.baby_name&&!p.age_band&&!store.get('bs-asked:'+S.email)){store.set('bs-asked:'+S.email,'1');H.length=0;cur=null;openBaby('studio')}
    else show(['studio','shoots','you'].includes(start)?start:'studio',{root:true});
    resumeStart(!!(!p.baby_name&&!p.age_band));
    renderGiftRow();resumeGift();
  }catch(e){bootDone();if(e.status!==401){show('welcome');console.error('load failed',e&&e.stack||e);toast(e.message)}}
}
/* a parent who picked a set and a photo on baby-shoot.com lands here ready to shoot */
async function resumeStart(onboarding){let raw=null;try{raw=localStorage.getItem('bs-start')||sessionStorage.getItem('bs-start')}catch(e){}
  if(!raw)return;try{localStorage.removeItem('bs-start');sessionStorage.removeItem('bs-start')}catch(e){}
  let st;try{st=JSON.parse(raw)}catch(e){return}if(!st||!st.img||Date.now()-(st.t||0)>2*86400000)return;
  if(location.search.includes('start='))history.replaceState(null,'','/app'+location.hash);
  if(st.set&&byId(st.set)){setMode('one');S.pick=st.set;renderGrid();sync()}
  if(S.refs.length<5){S.uploading++;renderUps();try{const b=await (await fetch(st.img)).blob();const fd=new FormData();fd.append('photo',new File([b],'photo.jpg',{type:'image/jpeg'}));const r=await api('/api/b/refs',{form:fd});S.refs.push(r.id);S.justAdded=r.id}catch(e){toast(e.code==='too_small'?'That photo is too small. Add the original from your gallery.':"We couldn't add your photo. Please add it again.")}finally{S.uploading--;renderUps();sync()}}
  if(!onboarding&&S.pick){S.after='one';openPhotos()}}
function setBalance(b,p){S.balance=b|0;const prof=p||S.me?.profile||{};const made=S.shoots.reduce((a,s)=>a+s.baby_photos.length,0);S.freeLeft=!!prof.free_photo_granted&&S.balance>=1&&!made&&!S.orders.length}
async function refreshMe(){try{const me=await api('/api/b/me');S.me=me;setTimeout(renderGiftRow);S.orders=me.orders||[];S.shoots=me.shoots||[];S.refs=me.refs||S.refs;setBalance(me.balance,me.profile);sync();syncDock();renderShoots()}catch(e){}}
function signedOut(){S.me=null;S.token=null;S.shoots=[];S.refs=[];S.orders=[];S.spUse=[];blobCache.clear();document.documentElement.dataset.sex='';if(!$('#welcome').hidden)return;closeSheets('force');show('welcome',{root:true})}

/* Google sign-in. With a client ID set, Google hands the person straight back to this page
   (so Google's screen names baby-shoot.com, not the database's address), and the page then
   passes Google's proof of identity to Supabase. Without one, it falls back to Supabase's own flow. */
const GKEY='bs-gauth';
const rnd=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,'0')).join('');
async function sha256hex(t){const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));return Array.from(new Uint8Array(d),b=>b.toString(16).padStart(2,'0')).join('')}
$('#w-google').onclick=async()=>{if(!S.sb)return;const b=$('#w-google');b.disabled=true;
  if(S.cfg?.googleClientId&&window.crypto?.subtle){try{
    const nonce=rnd(32),state=rnd(16);sessionStorage.setItem(GKEY,JSON.stringify({nonce,state}));
    const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    Object.entries({client_id:S.cfg.googleClientId,redirect_uri:location.origin+'/app',response_type:'id_token',scope:'openid email profile',nonce:await sha256hex(nonce),state,prompt:'select_account'}).forEach(([k,v])=>u.searchParams.set(k,v));
    location.href=u.toString();return}catch(e){}}
  const {error}=await S.sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+'/app',queryParams:{prompt:'select_account'}}});if(error){b.disabled=false;toast("Google sign-in didn't open. Try email instead.")}};
/* Back from Google: check it is our own request, then sign in with Google's ID token. */
async function finishGoogle(){
  if(!/[#&](id_token|error)=/.test(location.hash))return false;
  const h=new URLSearchParams(location.hash.slice(1));history.replaceState(null,'',location.pathname+location.search);
  let saved=null;try{saved=JSON.parse(sessionStorage.getItem(GKEY)||'null');sessionStorage.removeItem(GKEY)}catch(e){}
  if(h.get('error')){if(h.get('error')!=='access_denied')toast("Google sign-in didn't work. Try again, or use email.");return true}
  if(!saved||saved.state!==h.get('state')){toast("That sign-in link expired. Tap Continue with Google again.");return true}
  const {error}=await S.sb.auth.signInWithIdToken({provider:'google',token:h.get('id_token'),nonce:saved.nonce});
  if(error)toast("Google sign-in didn't work. Try again, or use email.");
  return true}
/* email sign-in: address, then the 6-digit code from the email */
let rsT=null;let pwMode=false;
const emailOk=()=>/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test($('#f-tel').value.trim());
function pStep(n){$('#p-step1').hidden=n!==1;$('#p-step2').hidden=n!==2;const g=$('#p-go');g.classList.remove('busy');
  if(n===1){if(pwMode){const ok=emailOk()&&(($('#f-pw')||{}).value||'').length>0;g.textContent=ok?'Log in':'Enter email and password';g.disabled=!ok}else{g.textContent=emailOk()?'Send code':'Enter your email';g.disabled=!emailOk()}}else{const ok=$('#f-otp').value.replace(/\D/g,'').length>=6;g.textContent=ok?'Sign in':'Enter the code';g.disabled=!ok}}
$('#w-phone').onclick=()=>{$('#f-tel').value='';$('#f-otp').value='';$('#p-err').hidden=true;pwMode=false;if($('#f-pw')){$('#f-pw').value='';$('#p-pw-wrap').hidden=true;$('#p-pw-toggle').textContent='Log in with a password instead';}pStep(1);show('phone');setTimeout(()=>$('#f-tel').focus(),350)};
$('#ph-back').onclick=()=>history.back();
$('#f-tel').addEventListener('input',()=>pStep(1));
if($('#p-pw-toggle')&&$('#f-pw')){
$('#p-pw-toggle').onclick=()=>{pwMode=!pwMode;$('#p-pw-wrap').hidden=!pwMode;$('#p-pw-toggle').textContent=pwMode?'Use a login code instead':'Log in with a password instead';$('#p-err').hidden=true;pStep(1);if(pwMode)setTimeout(()=>$('#f-pw').focus(),50)};
$('#f-pw').addEventListener('input',()=>pStep(1));
$('#f-pw').addEventListener('keydown',e=>{if(e.key==='Enter'&&!$('#p-go').disabled){e.preventDefault();$('#p-go').click()}});
}
/* codes are 6 digits; up to 8 is accepted in case the sign-in settings change. Auto-submit at 8, or at 6 after a short pause. */
let otpT=null;$('#f-otp').addEventListener('input',e=>{e.target.value=e.target.value.replace(/\D/g,'').slice(0,8);$('#p-err').hidden=true;pStep(2);clearTimeout(otpT);const n=e.target.value.length;if(n===8||n===6)otpT=setTimeout(()=>{if(!$('#p-go').disabled&&$('#f-otp').value.length===n)$('#p-go').click()},n===8?250:1400)});
function resendTimer(){let t=45;const b=$('#p-resend');b.disabled=true;clearInterval(rsT);const tick=()=>{b.textContent=t>0?`Send a new code in ${t} s`:'Send a new code';b.disabled=t>0;t--;if(t<-1)clearInterval(rsT)};tick();rsT=setInterval(tick,1000)}
async function sendCode(){const email=$('#f-tel').value.trim().toLowerCase();const {error}=await S.sb.auth.signInWithOtp({email,options:{shouldCreateUser:true,emailRedirectTo:location.origin+'/app',data:{source:'baby'}}});if(error)throw error;return email}
$('#p-resend').onclick=async()=>{try{await sendCode();toast('New code sent');resendTimer()}catch(e){toast(e.message||"Couldn't send. Try again in a minute.")}};
$('#p-change').onclick=()=>{pStep(1);setTimeout(()=>$('#f-tel').focus(),100)};
$('#p-go').onclick=async()=>{const g=$('#p-go');
  if(!$('#p-step1').hidden){
    if(pwMode){if(!emailOk()||!$('#f-pw').value||!S.sb)return;g.disabled=true;g.classList.add('busy');g.textContent='Checking';
      const {error}=await S.sb.auth.signInWithPassword({email:$('#f-tel').value.trim().toLowerCase(),password:$('#f-pw').value});
      if(error){pStep(1);toast("That email or password didn't work. Check them and try again.")}return}
    if(!emailOk()||!S.sb)return;g.disabled=true;g.classList.add('busy');g.textContent='Sending';
    try{const em=await sendCode();$('#p-num').textContent=em;$('#f-otp').value='';pStep(2);resendTimer();setTimeout(()=>$('#f-otp').focus(),100)}
    catch(e){pStep(1);toast(/rate|seconds/i.test(e.message||'')?'Please wait a minute before asking for another code.':(e.message||"Couldn't send the code."))}return}
  g.disabled=true;g.classList.add('busy');g.textContent='Checking';
  const {error}=await S.sb.auth.verifyOtp({email:$('#f-tel').value.trim().toLowerCase(),token:$('#f-otp').value,type:'email'});
  if(error){pStep(2);$('#p-err').textContent="That code didn't match or has expired. Check the latest email, or send a new code.";$('#p-err').hidden=false;return}
  clearInterval(rsT);/* onAuthStateChange loads the app */};
$('#f-tel').addEventListener('keydown',e=>{if(e.key==='Enter'&&emailOk()){e.preventDefault();$('#p-go').click()}});

/* ---------- welcome wall ---------- */
const wallIds=['krishna','pookalam','sage','paper-moon','marigold','teddy','lotus','chai','flower-nest','rose-heart','balloon','kites','diwali','heart-bowl','shiva'];
$$('.wall .col').forEach((c,ci)=>{const l=wallIds.filter((_,i)=>i%3===ci);for(let k=0;k<4;k++)l.forEach(id=>{const im=new Image();im.src=IMG[id];im.alt='';im.decoding='async';c.append(im)})});

/* ---------- baby details ---------- */
AGES.forEach(([k,l])=>{const b=document.createElement('button');b.className='opt';b.setAttribute('role','radio');b.setAttribute('aria-checked','false');b.textContent=l;b.onclick=()=>{S.baby.age=k;$$('#ages .opt').forEach(x=>x.setAttribute('aria-checked',String(x===b)));$('#age-note').hidden=k!=='2+';canGo()};$('#ages').append(b)});
SEXES.forEach(([k,l])=>{const b=document.createElement('button');b.className='opt sx';b.setAttribute('role','radio');b.setAttribute('aria-checked','false');b.textContent=l;b.dataset.k=k;b.onclick=()=>{S.baby.sex=k;document.documentElement.dataset.sex=k==='boy'?'boy':'';$$('.opt.sx').forEach(x=>x.setAttribute('aria-checked',String(x===b)))};$('#sexes').append(b)});
const canGo=()=>{const n=$('#f-name').value.trim(),b=$('#baby-go');b.disabled=!(n&&S.baby.age);b.textContent=b.disabled?(n?'Choose an age':'Add a name and age'):'Continue'};
const keepInView=()=>{const f=$('#f-name');if(document.activeElement===f)f.closest('.field').scrollIntoView({block:'center',behavior:'smooth'})};
$('#f-name').addEventListener('focus',()=>{setTimeout(keepInView,320);setTimeout(keepInView,700)});
window.visualViewport&&visualViewport.addEventListener('resize',keepInView);
$('#f-name').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur();$('#ages').closest('.field').scrollIntoView({block:'center',behavior:'smooth'})}});
$('#f-name').addEventListener('input',canGo);
const leaveBaby=()=>{sync();if(S.back==='studio')show('studio',{root:true});else history.back()};
$('#baby-go').onclick=()=>{S.baby.name=$('#f-name').value.trim().replace(/\s+/g,' ');api('/api/b/me',{body:{babyName:S.baby.name,ageBand:S.baby.age||undefined,sex:S.baby.sex||'none'}}).catch(e=>toast(e.message));leaveBaby()};
$('#baby-skip').onclick=leaveBaby;
function openBaby(back){S.back=back;$('#f-name').value=S.baby.name;$$('#ages .opt').forEach((x,i)=>x.setAttribute('aria-checked',String(AGES[i][0]===S.baby.age)));$$('.opt.sx').forEach(x=>x.setAttribute('aria-checked',String(x.dataset.k===S.baby.sex)));$('#age-note').hidden=S.baby.age!=='2+';$('#baby-skip').textContent=back!=='studio'?'Cancel':'Skip';canGo();show('baby')}

/* ---------- studio ---------- */
function mixFor(n,seed=0){const pools=FAMS.slice(1).map(f=>THEMES.filter(t=>t.fam===f));pools.forEach((p,i)=>p.length&&p.push(...p.splice(0,(seed+i)%p.length)));const out=[];for(let r=0;out.length<n&&r<60;r++)for(const p of pools)if(p[r]&&out.length<n)out.push(p[r].id);return out}
/* ---------- discovery: offers, search, filters, rails ---------- */
/* Studio newborn shoots in Delhi NCR start around Rs 25,000 (Dey's Photography Gold, Memories by Barkha Classic) and go to Rs 60,000. Checked Nov 2026. */
const STUDIO_FROM=25000;
const ANGLES=[['overhead','From above'],['eye','Eye level'],['close','Close-up']];
const FAM_SUB={'Indian':'Festivals, gods and home traditions','Floral':'Fresh flowers and soft colour','Playful':'Little props, big smiles','Classic':'Timeless studio looks','Minimal':'One colour, lots of texture','Fine art':'Moody light, painterly feel','Sky':'Moons, stars and clouds','Dress-up':'Tiny costumes and props'};
const FAVES=['krishna','balloon','cricket','paper-moon','marigold','flower-nest','white-bucket','teddy','rose-heart','diwali','lotus','sage'];
S.cam='';S.q='';
const norm=x=>String(x||'').toLowerCase();
function matches(t){if(S.fam!=='All'&&t.fam!==S.fam)return false;if(S.cam&&t.cam!==S.cam)return false;
  if(S.q){const hay=norm(t.name+' '+t.fam+' '+t.blurb+' '+(CAM[t.cam]||''));return norm(S.q).split(/\s+/).filter(Boolean).every(w=>hay.includes(w))}return true}
function browsing(){return S.fam==='All'&&!S.cam&&!S.q}
function renderChips(){const c=$('#chips');c.innerHTML='';
  FAMS.forEach(f=>{const n=f==='All'?THEMES.length:THEMES.filter(t=>t.fam===f).length;const b=document.createElement('button');b.className='chip';b.setAttribute('aria-pressed',String(f===S.fam));b.textContent=f;b.onclick=()=>{S.fam=f;renderChips();renderGrid();scrollToSets()};c.append(b)});
  const sep=document.createElement('i');sep.className='sep';c.append(sep);
  ANGLES.forEach(([k,l])=>{const b=document.createElement('button');b.className='chip';b.setAttribute('aria-pressed',String(S.cam===k));b.textContent=l;b.onclick=()=>{S.cam=S.cam===k?'':k;renderChips();renderGrid();scrollToSets()};c.append(b)})}
function scrollToSets(){const sc=$('#studio-scroll'),h=$('#chips');sc.scrollTo({top:Math.max(0,h.offsetTop-70),behavior:'smooth'})}
$('#q').addEventListener('input',e=>{S.q=e.target.value.trim();$('#q-x').hidden=!S.q;clearTimeout(window.__q);window.__q=setTimeout(renderGrid,120)});
$('#q-x').onclick=()=>{$('#q').value='';S.q='';$('#q-x').hidden=true;renderGrid();$('#q').focus()};
$('#q').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.target.blur();scrollToSets()}});
function tileEl(t,i){
  const inMix=S.mode==='shoot'?S.mix.indexOf(t.id):-1;const on=S.mode==='one'?S.pick===t.id:inMix>=0;
  const b=document.createElement('div');b.className='tile rv';b.style.transitionDelay=((i%4)*45)+'ms';b.setAttribute('aria-pressed',String(on));b.dataset.id=t.id;
  b.innerHTML=`<button class="ph" aria-label="${on?'Remove':'Choose'} ${esc(t.name)}"><img src="${IMG[t.id]}" alt="" loading="lazy" decoding="async"><span class="pick">${on?(S.mode==='shoot'?inMix+1:'<svg><use href="#i-check"/></svg>'):''}</span></button><button class="look" aria-label="See ${esc(t.name)} full screen"><svg><use href="#i-expand"/></svg></button><b>${esc(t.name)}</b><span class="fam">${t.fam} · ${CAM[t.cam]||''}</span>`;
  b.querySelector('.ph').onclick=()=>toggle(t.id);b.querySelector('.look').onclick=()=>openViewer(t.id);return b}
const io='IntersectionObserver' in window?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -20px 0px'}):null;
const watchIn=el=>io?io.observe(el):el.classList.add('in');
function renderRails(){const r=$('#rails');r.innerHTML='';if(!browsing())return;
  const rails=[['Studio favourites','The sets we would start with',FAVES.map(byId).filter(x=>x&&x.blurb)],...FAMS.slice(1).map(f=>[f,FAM_SUB[f]||'',THEMES.filter(t=>t.fam===f)])];
  rails.forEach(([h,sub,list])=>{if(!list.length)return;const sec=document.createElement('section');sec.className='rail';
    sec.innerHTML=`<div class="rail-h gut"><div><h2>${esc(h)}</h2>${sub?`<p>${esc(sub)}</p>`:''}</div>${FAMS.includes(h)?`<button type="button">See all</button>`:''}</div><div class="rail-row"></div>`;
    const row=sec.querySelector('.rail-row');list.forEach((t,i)=>{const el=tileEl(t,i);row.append(el);watchIn(el)});
    const more=sec.querySelector('.rail-h button');if(more)more.onclick=()=>{S.fam=h;renderChips();renderGrid();scrollToSets()};r.append(sec)})}
function renderGrid(){
  renderRails();
  const g=$('#grid');g.innerHTML='';const list=THEMES.filter(matches);
  $('#grid-t').textContent=browsing()?'All sets':S.q?`Results for "${S.q}"`:[S.fam!=='All'?S.fam:'',S.cam?ANGLES.find(a=>a[0]===S.cam)[1]:''].filter(Boolean).join(' · ');
  $('#grid-n').textContent='';
  if(!list.length){g.innerHTML=`<div class="empty" style="grid-column:1/-1;padding-block:30px"><b>No sets match that yet</b><span class="muted small">Try another word, or <button class="linkbtn" id="clear-f">see every set</button>.</span></div>`;$('#clear-f').onclick=()=>{S.fam='All';S.cam='';S.q='';$('#q').value='';$('#q-x').hidden=true;renderChips();renderGrid()}}
  list.forEach((t,i)=>{const el=tileEl(t,i);g.append(el);watchIn(el)});
  syncDock();
}
/* offers at the top of the studio, sliding on their own */
let heroT=null;
function renderHero(){
  const tr=$('#hero-track');if(!tr)return;const name=S.baby.name||'your baby';const pics=ids=>`<div class="pics" aria-hidden="true">${ids.map(i=>`<img src="${IMG[i]}" alt="">`).join('')}</div>`;
  const sp=()=>Array.from({length:5},(_,i)=>`<i class="spark" style="left:${8+i*17}%;top:${10+(i*37)%70}%;animation-delay:${i*.5}s"></i>`).join('');
  const top=COUNTS().slice(-1)[0],p15=priceRupees(top),studio=STUDIO_FROM;const cards=[];
  const arrow='<svg><use href="#i-back"/></svg>';
  if(S.freeLeft)cards.push(`<div class="hcard h-free">${sp()}${pics(['krishna','balloon','marigold'])}<span class="k">First photo free</span><h3>One studio photo of ${esc(name)}, on us</h3><div class="hrow"><button class="go" data-hero="free">Pick a set ${arrow}</button></div></div>`);
  else if(S.balance>0)cards.push(`<div class="hcard h-free">${sp()}${pics(['paper-moon','flower-nest','teddy'])}<span class="k">Ready to use</span><h3>${S.balance} paid photo${S.balance>1?'s':''} waiting for ${esc(name)}</h3><div class="hrow"><button class="go" data-hero="free">Pick sets ${arrow}</button></div></div>`);
  else cards.push(`<div class="hcard h-free">${sp()}${pics(['paper-moon','flower-nest','teddy'])}<span class="k">Free remake included</span><h3>Try another set for ${rupee(priceRupees(1))}</h3><div class="hrow"><button class="go" data-hero="free">Pick a set ${arrow}</button></div></div>`);
  cards.push(`<div class="hcard h-deal">${pics(['diwali','lotus','rose-heart'])}<span class="k">Save over ${rupee(Math.floor((studio-p15)/1000)*1000)}</span><h3>${top} photos for ${rupee(p15)}</h3><span class="line"><span class="strike">${rupee(studio)}+ at a studio</span></span><div class="hrow"><button class="go" data-hero="plans">See plans ${arrow}</button></div></div>`);
  cards.push(`<div class="hcard h-how"><span class="k">How it works</span><h3>A studio shoot without leaving home</h3><div class="steps3"><span>Add photos</span><span>Pick sets</span><span>Get photos</span></div></div>`);
  tr.innerHTML=cards.join('');$('#hero-dots').innerHTML=cards.map((_,i)=>`<i${i?'':' class="on"'}></i>`).join('');
  tr.querySelectorAll('[data-hero]').forEach(b=>b.onclick=()=>{if(b.dataset.hero==='plans'){openPrices();return}setMode('one');scrollToSets()});
  const dots=()=>{const w=tr.firstElementChild?.offsetWidth+12||1;const k=Math.round(tr.scrollLeft/w);$$('#hero-dots i').forEach((d,i)=>d.classList.toggle('on',i===k));return k};
  tr.onscroll=()=>{clearTimeout(tr.__t);tr.__t=setTimeout(dots,60)};
  clearInterval(heroT);let paused=false;tr.ontouchstart=()=>{paused=true};tr.onpointerdown=()=>{paused=true};
  heroT=setInterval(()=>{if(paused||$('#studio').hidden||document.hidden)return;const w=tr.firstElementChild.offsetWidth+12;const k=(dots()+1)%cards.length;tr.scrollTo({left:k*w,behavior:'smooth'})},5200);
}
function toggle(id){
  if(S.mode==='one'){S.pick=S.pick===id?null:id}
  else{const i=S.mix.indexOf(id);if(i>=0)S.mix.splice(i,1);else if(S.mix.length<S.count)S.mix.push(id);else{toast(`Your shoot has ${S.count} sets. Remove one first.`);return}}
  renderGrid();
}
function setMode(m){S.mode=m;$('#seg').dataset.mode=m;$$('#seg button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===m)));$('#shootbox').hidden=m!=='shoot';if(m==='shoot'&&!S.mix.length)S.mix=mixFor(S.count);renderGrid()}
$$('#seg button').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
function renderCounts(){const c=$('#counts');c.innerHTML='';COUNTS().forEach(n=>{const b=document.createElement('button');b.className='count';const t=covered(n)?'Paid':rupee(priceRupees(n));const at=COUNTS().indexOf(n);const rb=at===2?'<i class="rb">Best value</i>':at===1?'<i class="rb" style="background:#ff99b7;color:#4a1029">Popular</i>':'';b.innerHTML=`${rb}<b>${n} photos</b><small>${t}</small>`;b.setAttribute('aria-label',`${n} photos, ${t}`);b.setAttribute('aria-pressed',String(n===S.count));b.onclick=()=>{const old=S.count;S.count=n;if(n<S.mix.length)S.mix=S.mix.slice(0,n);else if(n>old)fillMix(n);renderCounts();renderGrid()};c.append(b)})}
function syncDock(){
  const go=$('#go');const set=(l,t)=>{$('#go-l').textContent=l;$('#go-t').textContent=t};
  const was=go.disabled;$('#seg button[data-mode="one"]').innerHTML='One photo'+(S.freeLeft?'<span class="fr">Free</span>':'');
  if(S.mode==='one'){const t=S.pick&&byId(S.pick);go.disabled=!t;set(t?`Shoot ${t.name}`:'Tap a set to choose it',t?tagOf(1):'')}
  else{const n=S.mix.length,k=S.count-n;go.disabled=false;set(k===S.count?'Plan the shoot for me':k?`Add ${k} more for me`:`Start the ${n}-photo shoot`,k?'':tagOf(n));
    $('#mix-note').innerHTML=n===S.count?'<b>Your sets.</b> Tap one to change it.':`<b>${S.count-n} more to add.</b> Tap a plus to choose.`;renderStrip()}
  go.classList.toggle('idle',go.disabled);
  if(was&&!go.disabled){go.classList.remove('ready');void go.offsetWidth;go.classList.add('ready')}
  requestAnimationFrame(()=>document.documentElement.style.setProperty('--dock-h',($('#dock').offsetHeight+24)+'px'));
}
let fresh=-1;
function renderStrip(){
  const s=$('#mixstrip');const keep=s.scrollLeft;s.innerHTML='';
  for(let i=0;i<S.count;i++){const id=S.mix[i];const b=document.createElement('button');
    if(id){b.className='mix'+(i===fresh?' fresh':'');b.setAttribute('aria-label',`Set ${i+1}: ${byId(id).name}. Change it`);b.innerHTML=`<img src="${IMG[id]}" alt="">`}
    else{b.className='mix empty';b.setAttribute('aria-label',`Choose set ${i+1}`);b.innerHTML='<svg><use href="#i-plus"/></svg>'}
    b.onclick=()=>openSwap(i);s.append(b)}
  const sh=document.createElement('button');sh.className='mix shuf';sh.type='button';sh.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>Shuffle';sh.onclick=()=>$('#shuffle').click();s.append(sh);
  s.scrollLeft=keep;fresh=-1;
}
$('#shuffle').onclick=()=>{S.mix=mixFor(S.count,(Date.now()/1000|0)%97);renderGrid();$('#mixstrip').scrollLeft=0};
let swapAt=0,swapFam='All';
function openSwap(i){swapAt=i;swapFam='All';renderSwap();openSheet('swap')}
function renderSwap(){
  const cur=S.mix[swapAt];
  $('#sw-h').textContent=cur?`Change set ${swapAt+1}`:`Choose set ${swapAt+1}`;
  $('#sw-cur').innerHTML=cur?`<img src="${IMG[cur]}" alt=""><span><b>${esc(byId(cur).name)}</b><span>Now in your shoot</span></span>`:'';$('#sw-cur').hidden=!cur;
  $('#sw-rm').hidden=!cur||S.mix.length<=1;
  const c=$('#sw-chips');c.innerHTML='';FAMS.forEach(f=>{const b=document.createElement('button');b.className='chip';b.setAttribute('aria-pressed',String(f===swapFam));b.textContent=f;b.onclick=()=>{swapFam=f;renderSwap()};c.append(b)});
  const g=$('#sw-grid');g.innerHTML='';
  THEMES.filter(t=>swapFam==='All'||t.fam===swapFam).forEach(t=>{const used=S.mix.includes(t.id);const b=document.createElement('button');b.className='sw';if(used)b.disabled=true;
    b.innerHTML=`<img src="${IMG[t.id]}" alt="" loading="lazy">${used?`<em>${t.id===cur?'This one':'In shoot'}</em>`:''}<b>${esc(t.name)}</b>`;
    b.onclick=()=>{if(used)return;if(swapAt<S.mix.length)S.mix[swapAt]=t.id;else S.mix.push(t.id);const at=Math.min(swapAt,S.mix.length-1);fresh=at;closeSheets();renderGrid();toast(`Set ${at+1} is now ${t.name}`)};g.append(b)});
  $('#sheet-swap .body').scrollTop=0;
}
$('#sw-rm').onclick=()=>{S.mix.splice(swapAt,1);closeSheets();renderGrid();toast('Set removed')};
function fillMix(n){for(const id of mixFor(40,(Date.now()/1000|0)%53))if(S.mix.length<n&&!S.mix.includes(id))S.mix.push(id)}
$('#go').onclick=()=>{if(S.mode==='shoot'&&S.mix.length<S.count){const before=S.mix.length;fillMix(S.count);fresh=before;renderGrid();toast(before?`Added ${S.count-before} sets. Tap any to change it.`:'Your shoot is planned. Tap any set to change it.');return}S.after=S.mode;openPhotos()};

/* ---------- full-screen set viewer ---------- */
let vIndex=0;
function openViewer(id){const s=$('#slides');if(!s.childElementCount)THEMES.forEach(t=>{const d=document.createElement('div');d.className='slide';d.innerHTML=`<img src="${IMG[t.id]}" alt="${esc(t.name)}, example photo" loading="lazy">`;s.append(d)});show('viewer');vIndex=THEMES.findIndex(t=>t.id===id);requestAnimationFrame(()=>{s.scrollLeft=vIndex*s.clientWidth;syncViewer()})}
function syncViewer(){const s=$('#slides');vIndex=Math.max(0,Math.min(THEMES.length-1,Math.round(s.scrollLeft/Math.max(1,s.clientWidth))));const t=THEMES[vIndex];$('#counter').textContent=t.fam;$('#v-name').textContent=t.name;$('#v-blurb').textContent=t.blurb+'. Example photo.';$('#v-meta').textContent=`${t.fam} · ${CAM[t.cam]||''}`;$('#v-choose').textContent=S.mode==='one'?'Choose this set':(S.mix.includes(t.id)?'In your shoot':'Add to my shoot')}
$('#slides').addEventListener('scroll',()=>{clearTimeout(window.__v);window.__v=setTimeout(syncViewer,60)},{passive:true});
$('#v-choose').onclick=()=>{const id=THEMES[vIndex].id;if(S.mode==='one')S.pick=id;else if(!S.mix.includes(id)){if(S.mix.length>=S.count)S.mix.pop();S.mix.push(id)}show('studio');renderGrid()};

/* ---------- baby's photos ---------- */
function thumb(id){if(!S.thumbs[id])S.thumbs[id]=blobUrl(`/api/b/refs/${id}`);return S.thumbs[id]}
function renderUps(){
  const u=$('#ups');u.innerHTML='';
  if(S.bad){const d=document.createElement('div');d.className='up bad';d.innerHTML=`<img src="${S.bad.url}" alt="Photo that can't be used"><span>${esc(S.bad.msg)}</span><button class="x" aria-label="Remove this photo"><svg><use href="#i-x"/></svg></button>`;d.querySelector('.x').onclick=()=>{URL.revokeObjectURL(S.bad.url);S.bad=null;renderUps()};u.append(d)}
  S.refs.forEach((id,i)=>{const d=document.createElement('div');const picking=S.after==='surprise';const on=(S.spUse||[]).includes(id);
    d.className='up'+(id===S.justAdded?' new':'')+(picking?(on?' on':' out'):'');
    d.innerHTML=`<img alt="Photo ${i+1} of your baby">`+(picking?`<span class="sel" aria-hidden="true">${on?'<svg><use href="#i-check"/></svg>':''}</span>`:'')+`<button class="x" aria-label="Remove photo ${i+1}"><svg><use href="#i-x"/></svg></button>`;
    thumb(id).then(url=>d.querySelector('img').src=url).catch(()=>{});
    if(picking)d.onclick=e=>{if(e.target.closest('.x'))return;const s=new Set(S.spUse||[]);s.has(id)?s.delete(id):s.add(id);S.spUse=[...s];renderUps()};
    d.querySelector('.x').onclick=e=>{e.stopPropagation();S.refs=S.refs.filter(x=>x!==id);S.spUse=(S.spUse||[]).filter(x=>x!==id);renderUps();sync();api(`/api/b/refs/${id}`,{method:'DELETE'}).catch(er=>toast(er.message))};u.append(d)});
  for(let k=0;k<S.uploading;k++){const d=document.createElement('div');d.className='up';d.innerHTML='<span class="spin">Adding</span>';u.append(d)}
  if(S.refs.length+S.uploading<5){const a=document.createElement('button');a.className='up add';a.innerHTML=`<svg><use href="#i-plus"/></svg>${S.refs.length?'Add more':'Add photos'}`;a.onclick=()=>$('#file').click();u.append(a)}
  S.justAdded=null;
  const n=S.refs.length;$$('#meter i').forEach((m,i)=>m.classList.toggle('on',i<n));
  $('#like-word').textContent=n?`${n} of 5`:'None yet';
  const go=$('#ph-go');$('#ph-done').hidden=!!S.after;$('#consent-line').hidden=false;
  if(!S.after){go.hidden=true;$('#shape-wrap').hidden=true;$('#summary').hidden=true;return}
  go.hidden=false;$('#shape-wrap').hidden=false;$('#summary').hidden=false;
  if(S.after==='surprise'){const sel=(S.spUse||S.refs).filter(id=>S.refs.includes(id)).length;$('#summary').innerHTML=`<span class="sp-ic" style="width:40px;height:46px">${DICE}</span><span><b>For your surprise photos</b><span>${n>1?`Using ${sel} of ${n} photos`:'Add up to 5 for a closer likeness'}</span></span>`;go.disabled=!sel||S.uploading>0;go.textContent=S.uploading?'Adding your photos':!n?'Add a photo first':!sel?'Pick at least one photo':'Use these photos';return}
  const ids=S.after==='one'?[S.pick]:S.mix;const k=ids.length;
  $('#summary').innerHTML=`<span class="stack">${ids.slice(0,3).map(i=>`<img src="${IMG[i]}" alt="">`).join('')}</span><span><b>${S.after==='one'?esc(byId(S.pick).name):k+' photos, mixed sets'}</b><span>${tagOf(k)} · ready in about ${k===1?'1 minute':Math.max(2,Math.ceil(k/4))+' minutes'}</span></span>`;
  go.disabled=!n||S.uploading>0;
  go.textContent=S.uploading?'Adding your photos':!n?'Add a photo first':covered(k)?(k===1&&S.freeLeft?'Make my free photo':`Make ${k===1?'my photo':'my '+k+' photos'}`):`Continue · ${rupee(priceRupees(k))}`;
}
/* shrink big phone photos before upload; the server still checks the size */
async function prepare(file){
  try{const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});const m=Math.max(bmp.width,bmp.height);if(m<=2048&&file.type==='image/jpeg'&&file.size<4e6){bmp.close&&bmp.close();return file}
    const s=Math.min(1,2048/m);const c=document.createElement('canvas');c.width=Math.round(bmp.width*s);c.height=Math.round(bmp.height*s);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);bmp.close&&bmp.close();
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.92));return b?new File([b],'photo.jpg',{type:'image/jpeg'}):file}catch(e){return file}}
$('#file').addEventListener('change',async e=>{
  const files=[...e.target.files].slice(0,5-S.refs.length);e.target.value='';if(!files.length)return;
  if(S.bad){URL.revokeObjectURL(S.bad.url);S.bad=null}
  S.uploading+=files.length;renderUps();
  await Promise.all(files.map(async f=>{const prev=URL.createObjectURL(f);
    try{const fd=new FormData();fd.append('photo',await prepare(f));const r=await api('/api/b/refs',{form:fd});S.refs.push(r.id);if(S.after==='surprise')S.spUse=[...(S.spUse||[]),r.id];S.justAdded=r.id;URL.revokeObjectURL(prev)}
    catch(err){S.bad={url:prev,msg:err.code==='too_small'?'Too small. Add the original photo, not a screenshot.':err.message}}
    finally{S.uploading--;renderUps();sync()}}));
});
SHAPES.forEach(([k,l,[w,h]])=>{const b=document.createElement('button');b.className='shape';b.setAttribute('aria-pressed',String(k===S.shape));b.innerHTML=`<i style="width:${w}px;height:${h}px"></i>${l}<small>${k}</small>`;b.onclick=()=>{S.shape=k;$$('.shape').forEach(x=>x.setAttribute('aria-pressed',String(x===b)))};$('#shapes').append(b)});
function openPhotos(){S.shape=S.prefs.shape||'4:5';$$('.shape').forEach((x,i)=>x.setAttribute('aria-pressed',String(SHAPES[i][0]===S.shape)));renderUps();openSheet('photos')}
$('#ph-go').onclick=()=>{if(S.after==='surprise'){if(!(S.spUse||[]).some(id=>S.refs.includes(id))){toast('Pick at least one photo of your baby.');return}closeSheets();if($('#surprise-s').hidden)show('surprise-s');sxRender();return}const ids=S.after==='one'?[S.pick]:[...S.mix];if(!covered(ids.length)){openPay(ids);return}startShoot(ids,$('#ph-go'))};

async function startShoot(ids,btn){
  S.celebrate=!S.shoots.some(x=>x.baby_photos.some(p=>p.status==='done'));
  if(btn){btn.disabled=true;btn.classList.add('busy');btn.textContent='Starting your shoot'}
  const slow=btn&&setTimeout(()=>{btn.textContent='Still starting…'},8000);
  try{const r=await api('/api/b/shoots',{body:{themeIds:ids,shape:S.shape,refIds:S.refs.slice(0,5)},timeout:40000});clearTimeout(slow);
    S.balance=Math.max(0,S.balance-ids.length);S.freeLeft=false;
    const shoot={id:r.id,shape:S.shape,status:'running',created_at:new Date().toISOString(),baby_photos:ids.map((t,i)=>({id:'tmp'+i,idx:i,theme_id:t,status:'queued'}))};
    S.shoots.unshift(shoot);busy=false;closeSheets('force');develop(shoot);watchShoot(r.id);sync();
  }catch(e){clearTimeout(slow);
    if(e.code==='timeout'){await refreshMe();const fresh=S.shoots.find(x=>Date.now()-new Date(x.created_at).getTime()<120000&&x.status==='running');if(fresh){busy=false;closeSheets('force');develop(fresh);watchShoot(fresh.id);return}}
    if(btn){btn.classList.remove('busy');btn.disabled=false;renderUps()}
    if(e.code==='needs_payment'){await refreshMe();openPay(ids);return}
    if(e.code==='no_photos'){S.refs=[];renderUps()}
    toast(e.message);
  }
}

/* ---------- paying ---------- */
let payIds=null,busy=false,rzpReady=null;
function loadRazorpay(){if(window.Razorpay)return Promise.resolve();if(!rzpReady)rzpReady=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://checkout.razorpay.com/v1/checkout.js';s.onload=ok;s.onerror=()=>{rzpReady=null;no(new Error("Couldn't open payments. Check your internet."))};document.head.append(s)});return rzpReady}
function openPay(ids){payIds=ids;const n=ids.length,p=priceRupees(n);
  $('#pay-h').textContent=n===1?'Pay for your photo':`Pay for ${n} photos`;
  $('#pay-sum').innerHTML=`<span class="stack">${ids.slice(0,3).map(i=>`<img src="${IMG[i]}" alt="">`).join('')}</span><span><b>${n===1?esc(byId(ids[0]).name):n+'-photo shoot'}</b><span>${SHAPE_NAME[S.shape]}</span></span><span class="amt">${rupee(p)}</span>`;
  const pf=$('#pay-free');
  if(S.freeLeft&&n>1){pf.hidden=false;pf.innerHTML='Your free photo is still unused. <button class="linkbtn" id="try-free" type="button">Try one set free first</button>';$('#try-free').onclick=()=>{closeSheets();setMode('one');toast('Pick any set. Your first photo is free')}}
  else if(S.balance>0){pf.hidden=false;pf.textContent=`You have ${S.balance} photo${S.balance>1?'s':''} left from before. ${S.balance>1?'They stay':'It stays'} in your account for next time.`}
  else if(n>1){pf.hidden=false;pf.innerHTML=`<span class="save-line">A newborn studio shoot in Delhi NCR starts around <b>${rupee(STUDIO_FROM)}</b>. Here, ${n} photos cost <b>${rupee(priceRupees(n))}</b>.</span>`}
  else pf.hidden=true;
  if(!loadRazorpay.ok&&S.cfg?.payments==='razorpay')loadRazorpay().catch(()=>{});
  $('#pay-err').hidden=true;const b=$('#pay-go');b.disabled=false;b.className='btn main';b.textContent=`Pay ${rupee(p)}`;closeSheets('swap');openSheet('pay');$('#sheet-pay .body').scrollTop=0}
function payFailed(msg){busy=false;const b=$('#pay-go');b.disabled=false;b.className='btn main';b.textContent='Try again · '+rupee(priceRupees(payIds.length));$('#pay-err').textContent=msg||"Payment didn't go through. No money was taken. Try again, or pick another way to pay.";$('#pay-err').hidden=false}
async function paid(orderId){const b=$('#pay-go');b.classList.remove('busy');b.classList.add('paid');b.innerHTML='<svg><use href="#i-check"/></svg>Paid';
  await refreshMe();await sleep(500);busy=false;closeSheets('force');await startShoot(payIds,null)}
$('#pay-go').onclick=async()=>{
  const b=$('#pay-go'),ids=payIds,n=ids.length;if(busy)return;busy=true;b.disabled=true;b.classList.add('busy');b.textContent='Opening payment';$('#pay-err').hidden=true;
  let order;try{order=await api('/api/b/checkout',{body:{pack:packFor(n)}})}catch(e){payFailed(e.message);return}
  if(order.mode==='sandbox'){try{await api('/api/checkout/sandbox',{body:{orderId:order.orderId}});await paid(order.orderId)}catch(e){payFailed(e.message)}return}
  try{await loadRazorpay()}catch(e){payFailed(e.message);return}
  b.textContent='Waiting for payment';
  const rz=new Razorpay({key:order.keyId,amount:order.amount,currency:order.currency,name:'Baby Shoot',description:order.description||`${n} photo${n>1?'s':''}`,image:location.origin+'/baby/icons/icon-192.png',order_id:order.razorpayOrderId,
    prefill:{email:S.email||undefined},notes:{order_id:order.orderId},theme:{color:getComputedStyle(document.documentElement).getPropertyValue('--brand-deep').trim()||'#d63f74'},
    handler:async resp=>{b.textContent='Confirming payment';
      for(let i=0;i<3;i++){try{await api('/api/checkout/verify',{body:resp});await paid(order.orderId);return}catch(e){if(e.status&&e.status<500&&e.status!==0){break}await sleep(1500)}}
      // The payment went through at Razorpay; our webhook adds the photos even if this check failed.
      await refreshMe();busy=false;if(covered(n)){closeSheets('force');startShoot(ids,null)}else payFailed("We're confirming your payment. If money was taken, your photos will appear within a few minutes, or contact us.")},
    modal:{ondismiss:()=>{if(busy&&!b.classList.contains('paid')){busy=false;b.disabled=false;b.className='btn main';b.textContent=`Pay ${rupee(priceRupees(n))}`}},confirm_close:true}});
  rz.on('payment.failed',r=>{payFailed(r?.error?.description?`${r.error.description} No money was taken.`:null)});
  rz.open();
};

/* ---------- surprise: one big button. Each tap uses one of the parent's photos; we pick a set they haven't had lately. ---------- */
const DICE='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.1" fill="currentColor"/></svg>';
let spRecent=[];try{spRecent=JSON.parse(store.get('bs-surprised')||'[]')}catch(e){}
const sx={st:'idle',id:null,shoot:null,t0:0,timer:null,fact:0};
const leftTxt=n=>`${n} photo${n===1?'':'s'} left`;
function syncSurprise(){const n=S.balance;
  $('#sp-sub').textContent=S.freeLeft?'Tap once and we pick the set. Your first one is free.':n?'Tap once and we pick a set you haven\'t tried.':'One tap, and we pick the set for you.';
  $('#sp-tag').textContent=S.freeLeft?'Free':n?leftTxt(n):'Play';
  const r=$('#r-surprise');if(r){r.hidden=!S.refs.length;$('#r-sp-tag').textContent=n?leftTxt(n):''}
  if(!$('#surprise-s').hidden)sxRender()}
function openSurprise(){if($('#surprise-s').hidden)show('surprise-s');if(sx.st==='shown'||sx.st==='failed')sxReset();else sxRender()}
function sxReset(){clearInterval(sx.timer);sx.st='idle';sx.id=null;sx.shoot=null;const c=$('#sx-card');c.classList.remove('flip','wait','peek');setTimeout(()=>{if(sx.st==='idle')$('#sx-img').removeAttribute('src')},500);sxRender()}
function sxRefs(){const use=(S.spUse&&S.spUse.length?S.spUse:S.refs).filter(id=>S.refs.includes(id)).slice(0,5);const w=$('#sx-refs');const key=use.join()+S.refs.length;if(w.dataset.k===key)return;w.dataset.k=key;
  w.innerHTML=S.refs.length?`<span class="th">${use.slice(0,3).map(id=>`<img data-r="${id}" alt="">`).join('')}</span><span class="tx">Using ${use.length} photo${use.length>1?'s':''} of ${esc(NAME())}</span><b>Change</b>`:`<span class="tx">Add a photo of ${esc(NAME())} once, then just tap</span><b>Add</b>`;
  w.querySelectorAll('[data-r]').forEach(i=>thumb(i.dataset.r).then(u=>i.src=u).catch(()=>{}))}
/* one place decides what every part of the screen says */
function sxRender(){const n=S.balance,b=$('#sx-btn'),free=S.freeLeft;sxRefs();
  const pill=$('#sx-left');pill.innerHTML=free?'<b>1</b> free photo':`<b>${n}</b> photo${n===1?'':'s'} left`;pill.classList.toggle('zero',!n);
  const T={idle:!S.refs.length?['Add photos','Start with one clear photo']:!n?['Get photos','You have no photos left']:[free?'Tap, it\'s free':'Surprise me',free?'Your first photo is on us':'Uses 1 photo'],
    shuffle:['Picking a set','Mixing up the sets'],making:['Making it','About a minute. You can leave this screen.'],ready:['Reveal','It\'s ready. Tap to turn it over.'],shown:[n?'Another one':'Get photos',n?`Uses 1 photo, ${n===1?'your last one':n+' left'}`:'That was your last photo'],failed:['Try again','That one didn\'t work, so your photo came back']}[sx.st];
  $('#sx-l').textContent=T[0];$('#sx-sub').textContent=T[1];
  b.disabled=sx.st==='shuffle'||sx.st==='making';b.dataset.st=sx.st;$('#surprise-s').dataset.st=sx.st;
  const p=sx.shoot&&sx.shoot.baby_photos[0];
  $('#sx-h').innerHTML=sx.st==='shown'?`${esc(byId(p.theme_id).name)}`:sx.st==='ready'?'Ready to see it?':sx.st==='making'||sx.st==='shuffle'?`Something new for <span class="script">${esc(NAME())}</span>`:`What will <span class="script">${esc(NAME())}</span> get?`;
  $('#sx-acts').hidden=sx.st!=='shown';$('#sx-refs').hidden=sx.st!=='idle'&&sx.st!=='failed';const f=$('#sx-fact');f.hidden=!['shuffle','making','ready'].includes(sx.st);if(sx.st!=='making')f.textContent=''}
function sxProgress(){const el=Date.now()-sx.t0,p=Math.min(.94,el/estimate(1));$('#sx-ring').style.strokeDashoffset=String(100-p*100);
  const k=Math.floor(el/7000);if(k!==sx.fact){sx.fact=k;const f=$('#sx-fact');f.classList.remove('in');void f.offsetWidth;f.textContent=SX_FACTS[k%SX_FACTS.length];f.classList.add('in')}}
const SX_FACTS=['Newborns see best at 20 to 30 cm, about as far as your face while feeding.','Newborns can tell your voice from other voices in the first days.','A newborn\'s hands close around your finger by reflex. It fades in a few months.','Most babies start to smile back at around 6 to 8 weeks.'];
async function sxTap(){
  if(busy)return;try{navigator.vibrate&&navigator.vibrate(12)}catch(e){}
  if(sx.st==='ready'){sxReveal();return}
  if(sx.st==='shuffle'||sx.st==='making')return;
  if(!S.refs.length){sxPhotos();return}
  if(!S.balance){openPrices('surprise');return}
  const again=sx.st==='shown';clearInterval(sx.timer);sx.shoot=null;sx.id=null;sx.st='shuffle';$('#sx-card').classList.remove('flip','wait');sxRender();
  if(again)await sleep(420);busy=true;sxShuffle(true);const t=Date.now();
  try{const r=await api('/api/b/surprise',{body:{shape:S.prefs.shape||'4:5',refIds:(S.spUse&&S.spUse.length?S.spUse:S.refs).filter(id=>S.refs.includes(id)).slice(0,5),pay:'credits',avoid:spRecent.slice(0,20)},timeout:40000});
    spRecent=[r.themeId,...spRecent].slice(0,20);store.set('bs-surprised',JSON.stringify(spRecent));
    S.celebrate=!S.shoots.some(x=>x.baby_photos.some(p=>p.status==='done'));
    S.balance=Math.max(0,S.balance-1);S.freeLeft=false;const pl=$('#sx-left');pl.classList.remove('bump');void pl.offsetWidth;pl.classList.add('bump');
    const shoot={id:r.id,shape:S.prefs.shape||'4:5',status:'running',created_at:new Date().toISOString(),baby_photos:[{id:'tmp0',idx:0,theme_id:r.themeId,status:'queued'}]};
    S.shoots.unshift(shoot);sx.id=r.id;sx.shoot=shoot;sx.t0=Date.now();sx.fact=-1;watchShoot(r.id);
    await sleep(Math.max(0,1500-(Date.now()-t)));busy=false;sxShuffle(false);
    if(sx.st==='shuffle'){sx.st='making';$('#sx-card').classList.add('wait');sxProgress();sx.timer=setInterval(sxProgress,500)}sync();sxRender();
  }catch(e){busy=false;sxShuffle(false);sx.st='idle';sxRender();if(e.code==='needs_payment'){await refreshMe();openPrices('surprise');return}toast(e.message)}}
/* the prints behind flick through real sets while we pick, so the tap always answers */
let sxShuf=null;function sxShuffle(on){clearInterval(sxShuf);$('#sx-deck').classList.toggle('sx-mix',on);if(!on)return;let k=Math.random()*THEMES.length|0;const im=$$('#sx-deck .pr img');sxShuf=setInterval(()=>{im[k%im.length].src=IMG[THEMES[(k*7)%THEMES.length].id];k++},130)}
function sxUpdate(shoot){if(sx.id!==shoot.id)return;sx.shoot=shoot;const p=shoot.baby_photos[0];if(!p||p.status==='queued'||p.status==='running'||sx.st==='ready'||sx.st==='shown')return;
  clearInterval(sx.timer);const c=$('#sx-card');c.classList.remove('wait');
  if(p.status!=='done'){sx.st='failed';sx.id=null;sxRender();refreshMe();return}
  const im=$('#sx-img');im.onload=()=>{im.onload=null;$('#sx-ring').style.strokeDashoffset='0';sx.st='ready';c.classList.add('peek');sxRender()};showPhoto(im,p,'t',null,700)}
function sxReveal(){sx.st='shown';const c=$('#sx-card');c.classList.remove('peek');c.classList.add('flip');setTimeout(()=>{confetti()},260);S.celebrate=false;sxRender()}
function sxPhotos(){S.after='surprise';S.spUse=(S.spUse&&S.spUse.length?S.spUse:S.refs).slice();openPhotos()}
$('#sx-btn').onclick=sxTap;
$('#sx-refs').onclick=sxPhotos;
$('#sx-left').onclick=()=>openPrices('surprise');
$('#sx-save').onclick=()=>{const p=sx.shoot&&sx.shoot.baby_photos[0];if(p)savePhotos([p])};
$('#sx-open').onclick=()=>{if(sx.shoot)openPhoto(sx.shoot,0,'surprise-s')};
$('#sx-card').onclick=()=>{if(sx.st==='shown')$('#sx-open').click();else sxTap()};
$('#surprise').onclick=openSurprise;
$('#r-surprise').onclick=openSurprise;
document.addEventListener('click',e=>{if(e.target.closest('[data-surprise]'))openSurprise()});

/* ---------- gifts: buy a shoot for another parent, or claim one ---------- */
const GIFT_PACKS=['baby_6','baby_10','baby_15'];
const giftUrl=c=>'https://baby-shoot.com/gift/'+c;
const GIFT_IMG='/baby/sets/flower-nest.webp';
const BOW='<svg class="bow" viewBox="0 0 44 30" aria-hidden="true"><path d="M22 15C14 2 2 4 4 14s14 4 18 1zM22 15c8-13 20-11 18-1s-14 4-18 1z" fill="#ff7aa2"/><circle cx="22" cy="15" r="4.5" fill="#e0527f"/></svg>';
let gPack='baby_10',gLast=null;
function welcomeHint(){const w=$('#w-gift');if(!w)return;const c=store.get('bs-claim'),b=store.get('bs-giftbuy');
  w.classList.toggle('on',!!(c||b));$('#w-gift-t').textContent=c?'Sign in to claim your gift. Use any email or Google account, it takes a few seconds.':b?'Sign in to send your gift. Your GST invoice goes to this account.':''}
function giftRows(){const d=[{code:'baby_6',credits:8,price_minor:69900},{code:'baby_10',credits:15,price_minor:109900},{code:'baby_15',credits:25,price_minor:149900}];
  const r=(S.packs||[]).filter(x=>GIFT_PACKS.includes(x.code));return r.length===3?r:d}
function renderGiftRow(){const n=(S.me?.gifts||[]).length;const el=$('#you-gift-sub');if(el)el.textContent=n?`${n} gift${n>1?'s':''} sent. Send another`:'For someone with a new baby'}
const giftStatus=g=>g.status==='redeemed'?['Claimed','ok']:g.status==='expired'?['Expired','']:g.status==='void'?['Cancelled','']:['Not claimed yet',''];
function openGift(pack){if(pack&&GIFT_PACKS.includes(pack))gPack=pack;
  const rows=giftRows();$('#gf-packs').innerHTML=rows.map(r=>`<button class="gpk" type="button" data-code="${r.code}" aria-pressed="${r.code===gPack}">${r.code==='baby_10'?'<i>Most given</i>':''}<b>${r.credits} photos</b><span>${rupee(r.price_minor/100)}</span></button>`).join('');
  $$('#gf-packs .gpk').forEach(b=>b.onclick=()=>{gPack=b.dataset.code;gSync()});
  if(!$('#gf-from').value)$('#gf-from').value=store.get('bs-gift-from')||'';
  $('#gf-err').hidden=true;gSync();
  const list=S.me?.gifts||[];$('#gf-sent').hidden=!list.length;
  $('#gf-list').innerHTML=list.map((g,i)=>{const [t,c]=giftStatus(g);return `<button class="grow" type="button" data-i="${i}"><span class="l"><b>For ${esc(g.toName)}</b><span>${g.credits} photos · ${dateOf(g.createdAt)}</span></span><span class="st ${c}">${t}</span></button>`}).join('');
  $$('#gf-list .grow').forEach(b=>b.onclick=()=>showGift(list[+b.dataset.i]));
  closeSheets('swap');openSheet('gift');$('#sheet-gift .body').scrollTop=0}
function gSync(){const r=giftRows().find(x=>x.code===gPack)||giftRows()[1];$$('#gf-packs .gpk').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.code===gPack)));
  const go=$('#gf-go');go.className='btn main';go.disabled=false;go.textContent=`Pay ${rupee(r.price_minor/100)} and get the gift link`}
$('#gf-msg').addEventListener('input',e=>{$('#gf-cnt').textContent=e.target.value.length+' / 200'});
function giftFailed(msg){busy=false;gSync();if(msg){$('#gf-err').textContent=msg;$('#gf-err').hidden=false}}
$('#gf-go').onclick=async()=>{if(busy)return;const to=$('#gf-to').value.trim(),from=$('#gf-from').value.trim(),msg=$('#gf-msg').value.trim();
  if(!to){$('#gf-err').textContent='Add who the gift is for.';$('#gf-err').hidden=false;$('#gf-to').focus();return}
  if(!from){$('#gf-err').textContent="Add your name so they know who it's from.";$('#gf-err').hidden=false;$('#gf-from').focus();return}
  store.set('bs-gift-from',from);$('#gf-err').hidden=true;
  const b=$('#gf-go');busy=true;b.disabled=true;b.classList.add('busy');b.textContent='Opening payment';
  let order;try{order=await api('/api/b/gift',{body:{pack:gPack,toName:to,fromName:from,message:msg||undefined}})}catch(e){giftFailed(e.message);return}
  if(order.mode==='sandbox'){try{await api('/api/checkout/sandbox',{body:{orderId:order.orderId}});await giftPaid(order.orderId)}catch(e){giftFailed(e.message)}return}
  try{await loadRazorpay()}catch(e){giftFailed(e.message);return}
  b.textContent='Waiting for payment';
  const rz=new Razorpay({key:order.keyId,amount:order.amount,currency:order.currency,name:'Baby Shoot',description:order.description||'Gift shoot',image:location.origin+'/baby/icons/icon-192.png',order_id:order.razorpayOrderId,
    prefill:{email:S.email||undefined},notes:{order_id:order.orderId},theme:{color:getComputedStyle(document.documentElement).getPropertyValue('--brand-deep').trim()||'#d63f74'},
    handler:async resp=>{b.textContent='Confirming payment';
      for(let i=0;i<3;i++){try{await api('/api/checkout/verify',{body:resp});break}catch(e){if(e.status&&e.status<500&&e.status!==0)break;await sleep(1500)}}
      await giftPaid(order.orderId)},
    modal:{ondismiss:()=>{if(busy&&!b.classList.contains('paid'))giftFailed(null)},confirm_close:true}});
  rz.on('payment.failed',r=>{giftFailed(r?.error?.description?`${r.error.description} No money was taken.`:"Payment didn't go through. No money was taken. Try again.")});
  rz.open()};
async function giftPaid(orderId){const b=$('#gf-go');b.textContent='Making your gift link';
  let g=null;for(let i=0;i<8;i++){try{g=await api('/api/b/gift?order='+encodeURIComponent(orderId));if(g.status!=='pending')break}catch(e){}await sleep(1500)}
  if(!g||g.status==='pending'){giftFailed("We're confirming your payment. Your gift link will appear under You, Gift a shoot, within a few minutes. If money was taken and it doesn't, contact us.");return}
  b.classList.remove('busy');b.classList.add('paid');b.innerHTML='<svg><use href="#i-check"/></svg>Paid';
  $('#gf-to').value='';$('#gf-msg').value='';$('#gf-cnt').textContent='0 / 200';
  await refreshMe();busy=false;showGift(g,true)}
function giftText(g){return `Congratulations on your little one! ♥ I've gifted you a newborn photoshoot on Baby Shoot: ${g.credits} studio portraits of your baby, made from the photos on your phone. You pick the sets. Open this link to claim it:\n${giftUrl(g.code)}`}
function showGift(g,fresh){gLast=g;const open=g.status==='ready';
  $('#gd-h').textContent=fresh?'Your gift is ready':g.status==='redeemed'?'This gift was claimed':open?'Your gift link':'This gift is closed';
  $('#gd-p').textContent=open?'Send this link to the parents. They tap it, sign in, and the photos are theirs.':g.status==='redeemed'?`${g.toName} claimed it on ${dateOf(g.redeemedAt||g.createdAt)}. Thank you for the gift.`:g.status==='expired'?'This link expired before it was claimed. Contact us and we will help.':'This gift was cancelled.';
  $('#gd-card').innerHTML=`<div class="gp"><img src="${GIFT_IMG}" alt=""></div><div class="gt"><small>A newborn photoshoot</small><b>For ${esc(g.toName)}</b><span>${g.credits} studio photos<br>From ${esc(g.fromName)}</span>${g.message?`<q>${esc(g.message)}</q>`:''}</div>${BOW}`;
  $('#gd-link').textContent=giftUrl(g.code);$('#gd-link').hidden=!open;$('#sheet-gifted .gacts').hidden=!open;
  $('#gd-fine').textContent=open&&g.expiresAt?`The link works once, for one account. Valid until ${dateOf(g.expiresAt)}.`:'';
  closeSheets('force');openSheet('gifted')}
$('#gd-wa').onclick=()=>{if(!gLast)return;const u='https://wa.me/?text='+encodeURIComponent(giftText(gLast));const w=window.open(u,'_blank');if(!w)location.href=u};
$('#gd-copy').onclick=async()=>{if(!gLast)return;try{await navigator.clipboard.writeText(giftText(gLast));toast('Message and link copied')}catch(e){const r=document.createRange();r.selectNodeContents($('#gd-link'));const sel=getSelection();sel.removeAllRanges();sel.addRange(r);toast('Link selected. Copy it from here')}};
$('#you-gift').onclick=()=>openGift();
/* a parent who opened a gift link lands here; a relative who tapped "Gift a shoot" on the website lands here too */
async function resumeGift(){const c=store.get('bs-claim'),b=store.get('bs-giftbuy');welcomeHint();
  if(c){store.del('bs-claim');try{const r=await api('/api/b/gift/redeem',{body:{code:c}});await refreshMe();showClaimed(r)}catch(e){ask({title:"We couldn't add this gift",body:e.message,yes:'OK',no:'Close',onYes:()=>closeSheets()})}return}
  if(b){store.del('bs-giftbuy');setTimeout(()=>openGift(b),400)}}
function showClaimed(r){const n=r.credits;
  $('#gc-h').textContent=r.already?'This gift is in your account':'A gift for your baby';
  $('#gc-p').textContent=r.already?`The ${n} photos from ${r.fromName} are already in your account.`:`${r.fromName} has gifted you a newborn shoot. ${n} photos are now in your account.`;
  $('#gc-card').innerHTML=`<div class="gp"><img src="${GIFT_IMG}" alt=""></div><div class="gt"><small>From ${esc(r.fromName)}</small><b>${n} studio photos</b><span>You pick the sets. Free remake on each.</span>${r.message?`<q>${esc(r.message)}</q>`:''}</div>${BOW}`;
  const needBaby=!S.baby.name&&!S.baby.age;$('#gc-go').textContent=needBaby?'Tell us about your baby':`Plan my ${n}-photo shoot`;
  $('#gc-go').onclick=()=>{closeSheets('force');if(needBaby){store.set('bs-asked:'+S.email,'1');H.length=0;cur=null;openBaby('studio');return}
    show('studio',{root:true});if(COUNTS().includes(n)){S.count=n;S.mix=S.mix.slice(0,n);setMode('shoot');fillMix(n);renderCounts();renderGrid()}else setMode('shoot');scrollToSets()};
  closeSheets('force');openSheet('claimed')}

/* ---------- sheets ---------- */
document.addEventListener('click',e=>{const t=e.target.closest('[data-sheet]');if(!t)return;const k=t.dataset.sheet;if(k==='photos'){S.after=null;renderUps()}if(k==='history')renderHistory();if(k==='prices')renderPrices(null);openSheet(k);$('#sheet-'+k+' .body').scrollTop=0});
function openSheet(id){const t=H[H.length-1];if(!(t&&t.t==='sheet'&&!t.dead))hpush({t:'sheet'});$$('.screen').forEach(x=>x.inert=true);setTimeout(()=>{const f=$('#sheet-'+id+' .sheet-x, #sheet-'+id+' button');f&&f.focus({preventScroll:true})},350);$('#toast').classList.remove('on');$('#scrim').classList.add('on');$$('.sheet').forEach(s=>s.classList.toggle('on',s.id==='sheet-'+id))}
function closeSheets(how){if(busy&&how!=='force')return;if(how!=='pop'&&how!=='swap'){const t=H[H.length-1];if(t&&t.t==='sheet')t.dead=true}$$('.screen').forEach(x=>x.inert=false);$('#scrim').classList.remove('on');$$('.sheet').forEach(s=>s.classList.remove('on'))}
$('#scrim').onclick=()=>closeSheets();document.addEventListener('click',e=>{if(e.target.closest('[data-close]'))closeSheets()});document.addEventListener('keydown',e=>{if(e.key==='Escape')closeSheets()});

/* ---------- making the photos ---------- */
/* things to read while the photo is made: true newborn facts and a few warm lines with the baby's name */
const FACTS=[
  'A newborn sees most clearly at about 20 to 30 cm, roughly the distance to your face while feeding.',
  'Babies are born with around 300 bones. Many fuse as they grow, which is why adults have 206.',
  'A newborn already knows their mother\'s voice. They heard it for months before birth.',
  'On the first day, a baby\'s stomach is about the size of a cherry.',
  'Newborns sleep 14 to 17 hours a day, in short stretches around the clock.',
  'Newborns often cry without tears. Tear production picks up over the first few weeks.',
  'That tight grip around your finger is a reflex babies are born with.',
  'A newborn can pick out the smell of their own mother within the first days.',
  'The first real social smile usually arrives at around 6 to 8 weeks.',
  'Of everything around them, newborns would rather look at a face.',
  'A newborn\'s heart beats about 120 to 160 times a minute, nearly twice as fast as yours.',
  'Babies are born without kneecaps that show on an X-ray. They start as soft cartilage.',
  'Newborns see the world mostly in black, white and grey. Colours fill in over the first months.',
  'A baby\'s brain roughly doubles in size during the first year.',
  'Newborns have about 10,000 taste buds, even on the roof of the mouth and inside the cheeks.',
  'Babies prefer sweet tastes from birth. Breast milk is naturally a little sweet.',
  'The soft spots on a baby\'s head let the skull grow quickly. They close over the first two years.',
  'A newborn breathes around 40 to 60 times a minute, much faster than an adult.',
  'Newborns can turn their head towards a sound within the first days.',
  'Many babies are born with blue or grey eyes that settle into their true colour over months.',
  'Hiccups are very common in newborns and usually don\'t bother them at all.',
  'A newborn\'s fingernails grow fast, which is why tiny mittens are so common.',
  'Babies startle at loud sounds with arms flung wide. It\'s called the Moro reflex.',
  'Stroke a newborn\'s cheek and they turn towards it. That\'s the rooting reflex that helps them feed.',
  'Hold a newborn upright with feet on a surface and they make little stepping movements.',
  'Newborns lose a little weight in the first days and usually regain it by two weeks.',
  'A newborn has more water in their body than an adult, about three quarters of their weight.',
  'Babies can recognise a song or story they often heard in the womb.',
  'Newborns can copy simple faces, like sticking out the tongue, within the first weeks.',
  'A baby\'s first poop, called meconium, is made of things swallowed in the womb.',
  'Newborns have very little control of their neck. Head control builds over the first three months.',
  'Some newborns have fine, soft body hair called lanugo, which falls away in a few weeks.',
  'A newborn\'s head is about a quarter of their whole length.',
  'Babies blink far less than adults, only a few times a minute.',
  'Newborns can sense the difference between their mother\'s milk and another mother\'s by smell.',
  'Skin-to-skin contact helps a newborn keep warm and steadies their heartbeat and breathing.',
  'Babies often sleep with arms up beside the head, a pose many studio photographers love.',
  'Newborn skin can peel a little in the first weeks. It\'s their outer layer adjusting to air.',
  'Newborns spend about half their sleep in REM, the stage linked to dreaming, far more than adults.',
  'A newborn can tell faces apart and soon prefers the faces they see most.',
  'Babies cry in the accent of the language they heard in the womb, research suggests.',
  'Newborns hear well from birth. Their hearing is checked in the first days in many hospitals.',
  'A baby triples their birth weight by around their first birthday.',
  'Babies are born able to swallow and breathe in a careful rhythm while feeding.',
  'Newborns prefer high, sing-song voices, the way most people naturally talk to babies.',
  'Babies\' first teeth are already forming under the gums at birth.',
  'A newborn can focus on high-contrast patterns like stripes and checks.',
  'Newborns often keep their hands in fists for the first weeks.',
  'A newborn\'s sense of touch is the most developed sense at birth.',
  'Newborns twitch and make little noises in their sleep. It\'s normal and part of how they rest.',
];
const he=()=>S.baby.sex==='boy'?'he':S.baby.sex==='girl'?'she':'they';
const nm=()=>S.baby.name||'your baby',Nm=()=>S.baby.name||'Your baby';
const LINES=[
  ()=>`${Nm()} will only be this small for a few weeks. This is how you keep it.`,
  ()=>`The light is being set up just for ${nm()}.`,
  ()=>`One day ${he()}'ll look at these and ask, "Was I really that tiny?"`,
  ()=>`${S.baby.name?S.baby.name+"'s":"Your baby's"} first studio shoot, with no car ride and no strange room.`,
  ()=>`Somewhere in this photo is a moment you'll want on the wall for years.`,
  ()=>`Tiny fingers, tiny toes. We're making sure every detail of ${nm()} stays true.`,
  ()=>`The wrap is being folded just so, the way studio photographers do it.`,
  ()=>`Grandparents are going to ask for a print of this one.`,
  ()=>`No posing for hours. ${Nm()} gets to stay right where ${he()} is happiest.`,
  ()=>`These weeks go fast. A photo like this slows them down a little.`,
  ()=>`${Nm()}'s face is the star. Everything else is just the set.`,
  ()=>`The soft light is being balanced so ${POS()} skin looks just as it does in your arms.`,
  ()=>`This is the kind of photo that ends up on a nursery wall.`,
  ()=>`Studios charge thousands for this moment. ${Nm()} is getting it from home.`,
  ()=>`One more minute. Good things take a little care.`,
  ()=>`Picture this framed beside your bed.`,
];
const KICKS=['Did you know?','Tiny fact','Newborn wonder','Fun fact','Little science','A sweet fact'];
/* a rotating card of facts and warm lines, placed on top of a photo that is still being made.
   Nothing repeats: each device works through every fact and line before any comes back. */
function freshPick(key,count,take){let seen=[];try{seen=JSON.parse(localStorage.getItem(key)||'[]')}catch(e){}
  let pool=[...Array(count).keys()].filter(i=>!seen.includes(i));if(pool.length<take){seen=[];pool=[...Array(count).keys()]}
  pool.sort(()=>Math.random()-.5);const out=pool.slice(0,take);try{localStorage.setItem(key,JSON.stringify(seen.concat(out)))}catch(e){}return out}
function factDeck(){const order=[];const f=freshPick('bs-facts',FACTS.length,8),l=freshPick('bs-lines',LINES.length,4);const k=[...KICKS].sort(()=>Math.random()-.5);
  f.forEach((fi,i)=>{order.push([k[i%k.length],FACTS[fi]]);if(i%2===1&&l.length)order.push([S.baby.name?'For '+S.baby.name:'Meanwhile',LINES[l.shift()]()])});return order}
function mountFacts(host,first){
  const card=document.createElement('div');card.className='fact';card.setAttribute('aria-live','polite');card.innerHTML='<span class="fact-k"></span><p></p><div class="fact-dots"></div>';host.append(card);
  const order=factDeck();if(first)order.unshift(first);const dots=card.querySelector('.fact-dots');dots.innerHTML=order.slice(0,6).map(()=>'<i></i>').join('');let i=0;
  const show=()=>{if(i>=order.length){const more=factDeck();order.push(...more)}const [k,t]=order[i];card.classList.add('out');setTimeout(()=>{card.querySelector('.fact-k').textContent=k;card.querySelector('p').textContent=t;card.classList.remove('out');
      const ds=[...dots.children];const pos=i%ds.length;ds.forEach((d,j)=>{d.classList.remove('on','done');if(j<pos)d.classList.add('done');if(j===pos){void d.offsetWidth;d.classList.add('on')}});i++},i?420:0)};
  show();const t=setInterval(show,5500);return{stop(){clearInterval(t);card.remove()}}}
let devFacts=null;
function stopFacts(){devFacts&&devFacts.stop();devFacts=null}
const STEPS=['Laying out the set','Lighting from the side','Wrapping and styling','Keeping the face true','Developing'];
let devId=null,devT0=0,stepT=null;
function develop(shoot,o={}){
  devId=shoot.id;devT0=o.resume?new Date(shoot.created_at).getTime():Date.now();const ph=shoot.baby_photos;const n=ph.length,one=n===1,shape=shoot.shape;
  $('#d-acts').hidden=true;$('#d-btn').hidden=false;renderShoots();
  const st=$('#d-stage');st.style.setProperty('--ar',AR[shape]);st.dataset.shape=shape;st.style.maxWidth=shape==='9:16'&&one?'300px':'';st.style.marginInline='auto';
  $('#d-tag').textContent=one?'Your photo':`${n} photos`;
  $('#d-title').textContent=one?byId(ph[0].theme_id).name:`${NAME().replace(/^./,c=>c.toUpperCase())} in the studio`;
  const tray=(p,i)=>`<div class="tray go" id="t${i}"><div class="fillw" aria-hidden="true"><img src="${IMG[p.theme_id]}" alt=""></div><img src="${IMG[p.theme_id]}" alt=""><div class="grain"></div>${one?'':`<span class="ex" aria-hidden="true"><svg><use href="#i-expand"/></svg></span><span class="failmsg">Didn't work<small>Not charged</small></span>`}</div>`;
  st.innerHTML=one?tray(ph[0],0):`<div class="contact">${ph.map(tray).join('')}</div>`;
  show('develop');$('#bar').style.width='4%';$('#d-note').hidden=false;const db=$('#d-btn');db.className='btn soft';db.textContent='Keep browsing sets';db.dataset.go='studio';
  clearInterval(stepT);let k=0;const est=estimate(n);
  const tick=()=>{const el=(Date.now()-devT0);const p=Math.min(.92,el/est);$('#step-text').textContent=STEPS[Math.min(STEPS.length-1,Math.floor(p*STEPS.length))];$('#bar').style.width=Math.max(4,p*100)+'%';const left=Math.max(0,Math.round((est-el)/1000));$('#step-time').textContent=left>90?`about ${Math.ceil(left/60)} min`:left>5?`about ${left} s`:'almost there'};
  tick();stepT=setInterval(tick,1000);stopFacts();devFacts=mountFacts(one?$('#t0'):st);
}
const estimate=n=>(Math.ceil(n/6)*45+10)*1000;
function updateDevelop(shoot){
  if(devId!==shoot.id||$('#develop').hidden)return;
  const ph=shoot.baby_photos,n=ph.length;
  ph.forEach((p,i)=>{const t=$('#t'+i);if(!t)return;
    if(p.status==='done'&&!t.classList.contains('real')){const im=t.querySelector(':scope>img');im.onload=()=>{t.classList.add('real','done')};showPhoto(im,p,'t',null,700)}
    if(p.status==='failed'&&!t.classList.contains('fail'))t.classList.add('fail');
    if(p.status==='deleted')t.remove()});
  if(shoot.status!=='done'&&ph.some(p=>p.status==='queued'||p.status==='running'))return;
  clearInterval(stepT);stopFacts();$('#bar').style.width='100%';
  const ok=ph.filter(p=>p.status==='done'),failed=ph.filter(p=>p.status==='failed').length;
  if(n===1){if(ok.length){$('#step-text').textContent='Ready';if(S.celebrate){S.celebrate=false;confetti()}$('#step-time').textContent='';setTimeout(()=>{if(!$('#develop').hidden&&devId===shoot.id)openPhoto(shoot,0,'studio',{replace:true})},1600)}else{$('#d-title').textContent="This one didn't work";$('#step-text').textContent="You weren't charged. The photo is back in your account, so you can try again.";$('#step-time').textContent='';$('#d-note').hidden=true;const db=$('#d-btn');db.className='btn main';db.textContent='Try again';db.dataset.go='studio'}return}
  if(S.celebrate&&ok.length){S.celebrate=false;confetti()}
  $('#d-tag').textContent=`${ok.length} photos`;
  $('#d-title').textContent=failed?`${ok.length} of ${n} photos are ready`:'Your shoot is ready';
  $('#step-text').textContent=failed?`${failed} didn't work, so you weren't charged for ${failed>1?'them':'it'}. ${failed>1?'They are':'It is'} back in your account to use again.`:'Tap any photo to save or share it';
  $('#step-time').textContent='';$('#d-note').hidden=true;$('#d-btn').hidden=true;$('#d-acts').hidden=!ok.length;
  $('#d-save').textContent=`Save all ${ok.length}`;$('#d-save').onclick=()=>saveMany(ok);$('#d-see').onclick=()=>show('shoots');
  $$('.contact .tray').forEach((t,i)=>{const p=ph[i];if(!p||p.status!=='done')return;const j=ok.indexOf(p);t.style.cursor='pointer';t.setAttribute('role','button');t.setAttribute('tabindex','0');t.onclick=()=>openPhoto(shoot,j,'develop')});
}
/* one poller per running shoot; keeps going when the parent leaves the screen */
async function watchShoot(id){
  if(S.watch.has(id))return;S.watch.add(id);let wait=3000;
  try{for(let i=0;i<400;i++){await sleep(document.hidden?Math.max(wait,8000):wait);
      let r;try{r=await api(`/api/b/shoots/${id}`)}catch(e){if(e.status===401||e.status===404)return;wait=Math.min(wait*1.5,15000);continue}
      wait=3000;const shoot=r.shoot;const k=S.shoots.findIndex(s=>s.id===id);if(k>=0)S.shoots[k]=shoot;else S.shoots.unshift(shoot);
      const sig=shoot.baby_photos.map(p=>p.id+p.status+(p.remade?1:0)).join('|');const changed=sig!==S['sig'+id];S['sig'+id]=sig;
      updateDevelop(shoot);sxUpdate(shoot);if(changed&&!$('#shoots').hidden)renderShoots();
      if(S.view&&S.view.shoot.id===id){S.view.shoot=shoot}
      const pending=shoot.baby_photos.some(p=>p.status==='queued'||p.status==='running');
      if(!pending){renderShoots();finished(shoot);return}}
  }finally{S.watch.delete(id)}
}
async function finished(shoot){
  await refreshMe();
  const ok=shoot.baby_photos.filter(p=>p.status==='done').length;
  if(!S.prefs.keep&&S.refs.length){const ids=[...S.refs];S.refs=[];S.thumbs={};ids.forEach(id=>api(`/api/b/refs/${id}`,{method:'DELETE'}).catch(()=>{}))}
  if(document.hidden&&S.prefs.notify&&ok&&'Notification' in window&&Notification.permission==='granted'){
    const title=ok>1?`${ok} photos are ready`:'Your photo is ready',body=`${S.baby.name?S.baby.name+"'s":'Your'} shoot is done. Tap to see it.`;
    try{const reg=await navigator.serviceWorker?.getRegistration();if(reg)reg.showNotification(title,{body,icon:'/baby/icons/icon-192.png',badge:'/baby/icons/icon-192.png',tag:shoot.id});else new Notification(title,{body,icon:'/baby/icons/icon-192.png'})}catch(e){}
  }else if(devId!==shoot.id&&!(sx.id===shoot.id&&!$('#surprise-s').hidden)&&!(S.view&&S.view.shoot.id===shoot.id&&!$('#result').hidden)){if(ok)toast(ok>1?`${ok} photos are ready in Shoots`:'Your photo is ready in Shoots')}
}

/* ---------- one photo ---------- */
const doneOf=shoot=>shoot.baby_photos.filter(p=>p.status==='done');
function openPhoto(shoot,i,from,o){S.view={shoot,i,from};renderView();show('result',o);fitFrame();showRemaking()}
function backTo(t){for(let i=H.length-2;i>=0;i--){const e=H[i];if(e.t==='screen'&&!e.dead){if(e.id===t){history.back();return}break}}show(t)}
function curPhoto(){const v=S.view;if(!v)return null;return doneOf(v.shoot)[v.i]||null}
function renderView(){zoomSet(1);const {shoot}=S.view;const list=doneOf(shoot);const n=list.length;if(!n){backTo(S.view.from||'studio');return}S.view.i=Math.min(S.view.i,n-1);const p=list[S.view.i],t=byId(p.theme_id);
  const f=$('#r-frame');f.style.setProperty('--ar',AR[shoot.shape]);f.dataset.shape=shoot.shape;f.classList.add('real');
  const im=$('#r-img');im.alt=`${t.name}, ${POS()} photo`;const th=purl(p,'t');if(th){im.src=th;const big=new Image();big.onload=()=>{if(im.dataset.src===th){im.dataset.src=big.src;im.src=big.src}};im.dataset.src=th;big.src=purl(p,'v')}else{im.removeAttribute('src');showPhoto(im,p,'v',null,1400)}
  $('#r-fill').removeAttribute('src');$('#r-name').textContent=t.name;
  $('#r-shape').textContent=SHAPE_NAME[shoot.shape]+(n>1?` · ${S.view.i+1} of ${n}`:'');$('#r-prev').hidden=S.view.i===0;$('#r-next').hidden=S.view.i===n-1;syncRedo();
  $('#r-main').textContent=S.view.from==='shoots'?'Back to shoots':(n>1?'Back to the shoot':'Shoot another set');fitFrame();showRemaking();closeCompare();$('#r-cmp').hidden=!(shoot.ref_ids&&shoot.ref_ids.length)}
function stepView(d){const v=S.view;if(!v)return;const j=v.i+d;if(j<0||j>=doneOf(v.shoot).length)return;v.i=j;renderView()}
$('#r-prev').onclick=()=>stepView(-1);$('#r-next').onclick=()=>stepView(1);
$('#r-close').onclick=()=>backTo(S.view?.from==='develop'?'develop':(S.view?.from||'studio'));
$('#r-main').onclick=()=>backTo(S.view?.from==='develop'?'develop':(S.view?.from||'studio'));
const Z={s:1,x:0,y:0};function zoomSet(s,x=0,y=0){const f=$('#r-frame'),im=$('#r-img');Z.s=Math.min(4,Math.max(1,s));const mx=(Z.s-1)*f.clientWidth/2,my=(Z.s-1)*f.clientHeight/2;Z.x=Math.max(-mx,Math.min(mx,Z.s>1?x:0));Z.y=Math.max(-my,Math.min(my,Z.s>1?y:0));im.style.transform=Z.s>1?`translate(${Z.x}px,${Z.y}px) scale(${Z.s})`:'';f.classList.toggle('zoomed',Z.s>1);f.style.touchAction=Z.s>1?'none':'pan-y'}
(()=>{let x0=null,y0=null,d0=0,s0=1,px=0,py=0,lastTap=0,lastTouch=0;const st=$('#r-stage'),f=$('#r-frame');const dist=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
  st.addEventListener('touchstart',e=>{lastTouch=Date.now();if(e.touches.length===2){d0=dist(e.touches);s0=Z.s;x0=null}else{x0=e.touches[0].clientX;y0=e.touches[0].clientY;px=Z.x;py=Z.y}},{passive:true});
  st.addEventListener('touchmove',e=>{if(e.touches.length===2&&d0){e.preventDefault();zoomSet(s0*dist(e.touches)/d0,Z.x,Z.y)}else if(Z.s>1&&x0!=null){e.preventDefault();zoomSet(Z.s,px+e.touches[0].clientX-x0,py+e.touches[0].clientY-y0)}},{passive:false});
  st.addEventListener('touchend',e=>{if(d0&&e.touches.length<2){d0=0;if(Z.s<1.05)zoomSet(1);return}if(x0==null)return;const dx=e.changedTouches[0].clientX-x0,dy=e.changedTouches[0].clientY-y0;const now=Date.now();
    if(Math.abs(dx)<10&&Math.abs(dy)<10&&e.target.closest('#r-frame')&&!e.target.closest('.r-nav')){if(now-lastTap<350){zoomSet(Z.s>1?1:2.5);lastTap=0}else lastTap=now}
    else if(Z.s===1&&Math.abs(dx)>50)stepView(dx<0?1:-1);x0=null},{passive:true});
  f.addEventListener('dblclick',()=>{if(Date.now()-lastTouch<1000)return;zoomSet(Z.s>1?1:2.5)})})();
document.addEventListener('keydown',e=>{if($('#result').hidden)return;if(e.key==='ArrowRight')stepView(1);if(e.key==='ArrowLeft')stepView(-1)});
function fitFrame(){const st=$('.r-stage'),f=$('#r-frame');if(!st||!f.dataset.shape||$('#result').hidden)return;const cs=getComputedStyle(st);const W=st.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),Hh=st.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom);const [a,b]=f.dataset.shape.split(':').map(Number);let w=W,h=W*b/a;if(h>Hh){h=Hh;w=Hh*a/b}f.style.width=Math.floor(w)+'px';f.style.height=Math.floor(h)+'px'}
addEventListener('resize',fitFrame);

/* takes, feedback and the free remake */
function syncTakes(){const p=curPhoto();if(!p)return;const used=!!p.remade;$('#takes').hidden=!used;const t=p.kept||'new';$$('#takes button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.take===t)));
  $('#fb').hidden=used;$('#fb-q').textContent=`Looks like ${S.baby.name||'your baby'}?`;$$('#fb button').forEach(b=>b.setAttribute('aria-pressed',String(p.feedback===b.dataset.fb)))}
$$('#takes button').forEach(b=>b.onclick=()=>{const p=curPhoto();if(!p)return;p.kept=b.dataset.take;syncTakes();showPhoto($('#r-img'),p,'v',p.kept,1400);api(`/api/b/photos/${p.id}`,{body:{action:'keep',take:p.kept}}).catch(e=>toast(e.message));toast(p.kept==='first'?'Keeping the first take':'Keeping the new take')});
$$('#fb button').forEach(b=>b.onclick=()=>{const p=curPhoto();if(!p)return;p.feedback=b.dataset.fb;syncTakes();api(`/api/b/photos/${p.id}`,{body:{action:'feedback',value:p.feedback}}).catch(()=>{});
  if(p.feedback==='yes')toast('Thanks. That helps us get better');else if(!p.remade)$('#r-redo').click();else toast('Thanks. Tell us more from Contact us in You')});
function syncRedo(){syncTakes();const p=curPhoto();const used=!!p?.remade,running=p&&remaking.has(p.id);$('#r-redo small').textContent=running?'Making':used?'Used':'Free';$('#r-redo').classList.toggle('used',used||running);$('#r-redo').setAttribute('aria-label',used?'Remake, already used for this photo':'Remake this photo, free')}
const remaking=new Set();
$('#r-redo').onclick=()=>{const p=curPhoto();if(!p)return;if(remaking.has(p.id)){toast('Your new take is on its way');return}if(p.remade){toast('This photo has had its free remake');return}
  ask({title:'Remake this photo?',body:'Same set, same baby, a fresh take. Every photo gets one free remake. You can keep whichever take you like.',yes:'Remake',no:'Keep this one',onYes:()=>remake(p)})};
async function remake(p){const shoot=S.view.shoot;
  try{await api(`/api/b/photos/${p.id}`,{body:{action:'remake'}})}catch(e){toast(e.message);return}
  remaking.add(p.id);syncRedo();showRemaking();
  for(let i=0;i<60;i++){await sleep(4000);let r;try{r=await api(`/api/b/shoots/${shoot.id}`)}catch(e){continue}
    const q=r.shoot.baby_photos.find(x=>x.id===p.id);if(!q)break;
    if(q.status==='done'&&q.remade){Object.assign(p,q);const k=S.shoots.findIndex(s=>s.id===shoot.id);if(k>=0)S.shoots[k]=r.shoot;if(S.view?.shoot.id===shoot.id)S.view.shoot=r.shoot;remaking.delete(p.id);
      if(!$('#result').hidden&&curPhoto()?.id===p.id){renderView();landed();toast('New take ready. Keep whichever you like')}else toast('Your new take is ready in Shoots');renderShoots();return}
    if(q.status==='done'&&!q.remade&&i>2){remaking.delete(p.id);showRemaking();syncRedo();toast("The remake didn't work this time. Your photo is unchanged, and you can try again.");return}}
  remaking.delete(p.id);showRemaking();syncRedo()}
let remakeFacts=null;
function showRemaking(){const p=curPhoto(),f=$('#r-frame'),on=!!(p&&remaking.has(p.id)&&!$('#result').hidden);f.classList.toggle('remaking',on);
  if(on){closeCompare();$('#r-cmp').hidden=true}else if(p){const sh=S.view&&S.view.shoot;$('#r-cmp').hidden=!(sh&&sh.ref_ids&&sh.ref_ids.length)}
  if(on&&!remakeFacts){remakeFacts=mountFacts(f,['Remaking','Same set, a fresh take of '+(S.baby.name||'your baby')+'. Usually under a minute.'])}
  if(!on&&remakeFacts){remakeFacts.stop();remakeFacts=null}}
function landed(){const f=$('#r-frame');f.classList.remove('landed');void f.offsetWidth;f.classList.add('landed');setTimeout(()=>f.classList.remove('landed'),1300)}
$('#r-del').onclick=()=>ask({title:'Delete this photo?',body:"It will be removed from your shoots. This can't be undone.",yes:'Delete',no:'Keep it',danger:true,onYes:delPhoto});
async function delPhoto(){const p=curPhoto();if(!p)return;try{await api(`/api/b/photos/${p.id}`,{method:'DELETE'})}catch(e){toast(e.message);return}
  p.status='deleted';const shoot=S.view.shoot;toast('Photo deleted');
  if(!doneOf(shoot).length){S.shoots=S.shoots.filter(s=>s.baby_photos.some(x=>x.status==='done'||x.status==='queued'||x.status==='running'));renderShoots();backTo(S.view.from==='develop'?'studio':S.view.from);return}
  renderShoots();renderView()}

/* before / after: drag across the photo to compare with the photo the parent added */
let cmpOn=false;
function closeCompare(){cmpOn=false;$('#r-cmp').setAttribute('aria-pressed','false');$('#r-frame .cmp')?.remove()}
$('#r-cmp').onclick=(e)=>{const p=curPhoto();if(p&&remaking.has(p.id))return;cmpClick(e)};const cmpClick=async e=>{e.stopPropagation();if(cmpOn){closeCompare();return}const v=S.view;const ref=v?.shoot.ref_ids?.[0];if(!ref)return;
  zoomSet(1);cmpOn=true;$('#r-cmp').setAttribute('aria-pressed','true');
  const c=document.createElement('div');c.className='cmp';c.style.setProperty('--p','50%');
  c.innerHTML='<img class="before" alt="The photo you added"><span class="line"></span><span class="knob"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg></span><span class="tag b">Your photo</span><span class="tag a">Baby Shoot</span>';
  $('#r-frame').append(c);
  try{c.querySelector('img').src=await blobUrl(`/api/b/refs/${ref}?w=1200`)}catch(err){closeCompare();$('#r-cmp').hidden=true;toast('The photo you added has been deleted, so there is nothing to compare with.');return}
  const move=x=>{const r=c.getBoundingClientRect();c.style.setProperty('--p',Math.max(0,Math.min(100,(x-r.left)/r.width*100))+'%')};
  let drag=false;c.addEventListener('pointerdown',ev=>{drag=true;c.setPointerCapture(ev.pointerId);move(ev.clientX)});c.addEventListener('pointermove',ev=>{if(drag)move(ev.clientX)});c.addEventListener('pointerup',()=>drag=false);
  ['touchstart','touchmove','touchend'].forEach(t=>c.addEventListener(t,ev=>ev.stopPropagation(),{passive:true}));
  let k=0;const demo=setInterval(()=>{if(drag||!cmpOn){clearInterval(demo);return}k++;c.style.setProperty('--p',(50+Math.sin(k/6)*22)+'%');if(k>38){clearInterval(demo);c.style.setProperty('--p','50%')}},30)};

/* save and share: full-quality JPEG straight from the server */
async function fileFor(p){const t=await token();const r=await fetch(photoPath(p.id,null,takeOf(p))+'&dl=1&r='+(p.remade?1:0),{headers:{'Authorization':'Bearer '+t},cache:'no-store'});if(!r.ok)throw new Error('dl');const b=await r.blob();return new File([b],`baby-shoot-${p.theme_id}-${(p.idx|0)+1}.jpg`,{type:'image/jpeg'})}
function download(file){const u=URL.createObjectURL(file);const a=document.createElement('a');a.href=u;a.download=file.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),30000)}
async function savePhotos(list){if(!list.length){toast('No photos yet');return}
  toast(list.length>1?`Getting ${list.length} photos ready`:'Getting your photo ready');
  try{const files=[];for(const p of list)files.push(await fileFor(p));
    if(files.length>1&&!(navigator.canShare&&navigator.canShare({files}))){const z=await zipOf(files);download(z)}else if(files.length===1)download(files[0]);
    else{try{await navigator.share({files});return}catch(e){if(e.name==='AbortError')return;download(await zipOf(files))}}
    toast(list.length>1?`${list.length} photos saved`:'Saved in full quality');askReview()}catch(e){toast("Couldn't save. Check your internet and try again.")}}
const saveMany=savePhotos;
/* Ask for a review once, right after a parent saves a photo they liked enough to keep. Reviews are checked before they appear on the site. */
let rvStars=0;
function askReview(){const k='bs-review:'+S.email;if(!S.email||store.get(k))return;store.set(k,'1');setTimeout(()=>{if($('.sheet.on'))return;openSheet('review')},1800)}
(function(){const st=$('#rv-stars');if(!st)return;const ok=()=>{$('#rv-send').disabled=!(rvStars&&$('#rv-body').value.trim().length>=10)};
  st.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;rvStars=+b.dataset.v;st.querySelectorAll('button').forEach(x=>{const on=+x.dataset.v<=rvStars;x.classList.toggle('on',on);x.setAttribute('aria-checked',String(+x.dataset.v===rvStars))});ok()});
  $('#rv-body').addEventListener('input',ok);
  $('#rv-send').onclick=async()=>{const b=$('#rv-send');b.disabled=true;try{await api('/api/b/review',{method:'POST',body:{rating:rvStars,body:$('#rv-body').value.trim(),name:$('#rv-name').value.trim(),city:$('#rv-city').value.trim(),show:$('#rv-ok').checked}});closeSheets();toast('Thank you. That really helps.')}catch(e){b.disabled=false;toast("Couldn't send. Try again.")}};
})();
let zipLib=null;function zipOf(files){if(!zipLib)zipLib=new Promise((ok,no)=>{const s=document.createElement('script');s.src='/baby/jszip.min.js';s.onload=ok;s.onerror=no;document.head.append(s)});
  return zipLib.then(async()=>{const z=new JSZip();files.forEach(f=>z.file(f.name,f));const b=await z.generateAsync({type:'blob'});return new File([b],`${(S.baby.name||'baby').replace(/[^\w-]+/g,'-').toLowerCase()}-shoot.zip`,{type:'application/zip'})})}
async function sharePhotos(list,wa){if(!list.length)return;try{const files=[];for(const p of list)files.push(await fileFor(p));
  const text=wa?`${S.baby.name?S.baby.name+"'s":'Our'} newborn shoot`:'';
  if(navigator.canShare&&navigator.canShare({files})){try{await navigator.share({files,text})}catch(e){}return}
  if(wa){download(files.length>1?await zipOf(files):files[0]);toast('Saved. Attach it in WhatsApp');return}
  download(files.length>1?await zipOf(files):files[0])}catch(e){toast("Couldn't share. Check your internet and try again.")}}
document.addEventListener('click',e=>{const b=e.target.closest('[data-share]');if(!b)return;const p=curPhoto();if(p)sharePhotos([p],b.dataset.share==='wa')});
document.addEventListener('click',e=>{const b=e.target.closest('#result [data-toast="Saved to your phone in full quality"]');if(!b)return;e.stopImmediatePropagation();const p=curPhoto();if(p)savePhotos([p])},true);

/* ---------- shoots ---------- */
const timeOf=d=>new Date(d).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'}).toLowerCase();
const dayOf=d=>{const x=new Date(d),t=new Date();const y=new Date(Date.now()-864e5);if(x.toDateString()===t.toDateString())return 'Today';if(x.toDateString()===y.toDateString())return 'Yesterday';return x.toLocaleDateString('en-IN',{day:'numeric',month:'short'})};
function renderShoots(){
  const L=$('#shoot-list');const list=S.shoots.filter(s=>s.baby_photos.some(p=>p.status!=='deleted'&&p.status!=='failed'));
  if(!list.length){L.innerHTML=`<div class="empty"><b style="font-size:17px">No photos yet</b><span class="muted small" style="max-width:26ch">Every photo you make is kept here, so you can save or share it again later.</span><button class="btn main" style="margin-top:12px" data-go="studio">Pick a set</button></div>`;return}
  L.innerHTML='';
  list.forEach(m=>{const done=doneOf(m),pend=m.baby_photos.filter(p=>p.status==='queued'||p.status==='running');const n=done.length+pend.length;const c=document.createElement('section');c.className='shoot-card';
    const first=m.baby_photos[0];
    c.innerHTML=`<div class="sc-head"><b>${m.baby_photos.length===1?esc(byId(first.theme_id).name):'Full shoot'}</b><span>${pend.length?`<i class="pending-dot"></i>${done.length} of ${n} ready`:`${n} photo${n>1?'s':''}`} · ${SHAPE_NAME[m.shape]} · ${dayOf(m.created_at)}, ${timeOf(m.created_at)}</span></div>
    <div class="strip" data-shape="${m.shape}" style="--ar:${AR[m.shape]}">${done.map((p,i)=>`<button class="ph-btn real" data-i="${i}" aria-label="Open ${esc(byId(p.theme_id).name)}"><img alt="" data-pid="${p.id}"><span class="ex" aria-hidden="true"><svg><use href="#i-expand"/></svg></span></button>`).join('')}${pend.map(p=>`<button class="ph-btn making" type="button" aria-label="${esc(byId(p.theme_id).name)}, still being made. Open progress"><img src="${IMG[p.theme_id]}" alt=""><span class="mk">Making…</span></button>`).join('')}</div>
    ${done.length?`<div class="sc-acts"><button class="btn soft" data-act="save"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v11m0 0-4-4m4 4 4-4"/><path d="M4.5 15v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15"/></svg>${done.length>1?`Save all ${done.length}`:'Save'}</button><button class="btn soft" data-act="share"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 19.8l1.2-3.9A8 8 0 1 1 8.3 18.7z"/><path d="M9.2 8.6c.3 2.9 2.4 5.2 5.6 6l1-1.3-1.8-1-.8.8c-1.2-.5-2.1-1.4-2.6-2.6l.8-.8-1-1.8z" stroke-width="1.4"/></svg>WhatsApp</button></div>`:''}`;
    c.querySelectorAll('img[data-pid]').forEach(im=>{const p=done.find(x=>x.id===im.dataset.pid);p?showPhoto(im,p,'t',null,500):setImg(im,photoPath(im.dataset.pid,500))});
    c.querySelectorAll('button.ph-btn:not(.making)').forEach(b=>b.onclick=()=>openPhoto(m,+b.dataset.i,'shoots'));
    c.querySelectorAll('button.ph-btn.making').forEach(b=>b.onclick=()=>{develop(m,{resume:true});watchShoot(m.id);updateDevelop(m)});
    c.querySelector('[data-act="save"]')?.addEventListener('click',()=>savePhotos(done));
    c.querySelector('[data-act="share"]')?.addEventListener('click',()=>sharePhotos(done,true));
    L.append(c)});
}

/* ---------- you ---------- */
function sync(){
  const made=S.shoots.reduce((a,m)=>a+doneOf(m).length,0);
  const nw=$('#nudge-wrap');nw.innerHTML=(!S.baby.name&&made&&!S.nudged)?'<div class="nudge"><span><b>Add your baby\'s name</b>Every shoot gets their name.</span><button class="linkbtn" id="nudge-go">Add</button><button class="x2" aria-label="Not now" id="nudge-x"><svg><use href="#i-x"/></svg></button></div>':'';
  if($('#nudge-go')){$('#nudge-go').onclick=()=>openBaby('you-studio');$('#nudge-x').onclick=()=>{S.nudged=true;sync()}}
  $('#studio-h').innerHTML=`Pick a set for <span class="script">${esc(NAME())}</span>`;syncSurprise();
  $('#shoots-h').innerHTML=S.baby.name?`<span class="script">${esc(S.baby.name)}'s</span> shoots`:'Your shoots';
  $('#ph-h').textContent=`Add ${POS()} photos`;
  $('#chip-text').textContent=S.baby.name||'Add baby';
  $$('[data-name]').forEach(e=>e.textContent=S.baby.name||'Your baby');
  $$('[data-avatar]').forEach(a=>{if(S.refs.length){a.innerHTML='<img alt="">';thumb(S.refs[0]).then(u=>{const i=a.querySelector('img');if(i)i.src=u}).catch(()=>{})}else a.textContent=S.baby.name?S.baby.name[0].toUpperCase():'+'});
  $('#you-age').textContent=S.baby.age?AGE_TXT[S.baby.age]:'Age not added';
  $('#you-photos').textContent=S.refs.length?`${S.refs.length} of 5 added`:'None added yet';
  $('#you-login').textContent=S.email?'Signed in as '+S.email:'';
  $('#you-price').textContent=S.freeLeft?'Your first photo is free':S.balance?`${S.balance} photo${S.balance>1?'s':''} ready to use`:`One photo ${rupee(priceRupees(1))}, packs from ${rupee(priceRupees(COUNTS()[0]))}`;
  $('#you-pays').textContent=S.orders.length?`${S.orders.length} payment${S.orders.length>1?'s':''}`:'None yet';
  $('#you-dl-sub').textContent=made?`${made} photo${made>1?'s':''} in full quality`:'No photos yet';
  $('#keep-sub').textContent=S.prefs.keep?'Kept for 90 days, then deleted':'Deleted after each shoot';
  $$('.row[role="switch"]').forEach(b=>b.setAttribute('aria-checked',String(!!S.prefs[b.dataset.pref])));
  if($('#studio').hidden===false)syncDock();renderCounts();
  const hk=[S.freeLeft,S.balance,S.baby.name,S.packs.length].join('|');if(hk!==S.heroKey){S.heroKey=hk;renderHero()}
}
let prAfter=null,prPick=null;
function openPrices(after){renderPrices(after||null);const on=$('.sheet.on');if(on)closeSheets('swap');openSheet('prices');$('#sheet-prices .body').scrollTop=0}
function renderPrices(after){prAfter=after;
  const rows=packRows(),single=rows[0].price_minor/100/rows[0].credits,each=r=>Math.round(r.price_minor/100/r.credits),max=each(rows[0]);
  prPick=(rows.find(r=>r.code==='baby_10')||rows[rows.length-1]).code;
  const free=S.freeLeft?`<div class="fr"><div class="fr-p" aria-hidden="true"><img src="${IMG.marigold}" alt=""><img src="${IMG.krishna}" alt=""><img src="${IMG['paper-moon']}" alt=""></div><div class="fr-t"><b>Free</b><h3 id="pr-h">${esc(POS(true))} first photo is on us</h3><p>Full quality, yours to keep. No card needed.</p></div><button class="btn main" id="fr-go" type="button">Make my free photo</button></div>`
    :`<div class="pr-top"><h3 id="pr-h">${after==='surprise'&&!S.balance?'Keep the surprises coming':'Get more photos'}</h3><p class="muted">${S.balance?`You have ${leftTxt(S.balance)}. We'll add the new ones to them.`:'Use them for sets you pick or for surprises.'}</p></div>`;
  const chart=`<div class="pc" role="img" aria-label="Price of one photo: ${rows.map(r=>`${rupee(each(r))} when you buy ${r.credits}`).join(', ')}"><div class="pc-h"><b>The more you get, the less each photo costs</b></div><div class="pc-b">${rows.map(r=>`<div class="pc-c" data-code="${r.code}"><span>${rupee(each(r))}</span><i style="height:${Math.round(each(r)/max*92)}px"></i><em>${r.credits} photo${r.credits>1?'s':''}</em></div>`).join('')}</div></div>`;
  const card=r=>{const n=r.credits,bn=bonusOf(r),full=single*n;
    return `<button class="pk" type="button" data-code="${r.code}" aria-pressed="false">${r.badge?`<i class="rb">${esc(r.badge)}</i>`:''}
      <span class="pk-a"><span class="nm">${esc(r.name)}</span><span class="ct"><b>${n} photo${n>1?'s':''}</b>${bn?`<u>+${bn} free</u>`:''}</span></span>
      <span class="pk-b"><b>${rupee(each(r))}</b><span>a photo</span></span>
      ${n>1?`<span class="pips" aria-hidden="true">${Array.from({length:n},(_,i)=>`<i${i>=n-bn?' class="f"':''}></i>`).join('')}</span>`:''}
      <span class="pk-c"><span>${n>1?'Any sets you like':'One set of your choice'}</span><span>${n>1?`<s>${rupee(full)}</s> `:''}<b>${rupee(r.price_minor/100)}</b></span></span></button>`};
  $('#plans').innerHTML=`${free}${chart}<div class="pks" role="group" aria-label="Packs">${[...rows].sort((a,b)=>(b.code==='baby_10')-(a.code==='baby_10')||b.credits-a.credits).map(card).join('')}</div>
    <ul class="incl"><li><svg><use href="#i-check"/></svg>One free remake with every photo</li><li><svg><use href="#i-check"/></svg>HD with no watermark</li><li><svg><use href="#i-check"/></svg>If a photo fails, it comes back to you</li></ul>
    <button class="linkbtn" id="pr-gift" type="button" style="align-self:center">Buying for someone else? Gift a shoot</button>
    <p class="src">Photos stay in your account for 12 months. For comparison, newborn shoots in Delhi NCR start around ${rupee(STUDIO_FROM)}: <a href="https://www.deysphotography.com/packages/newborn-baby-photography" target="_blank" rel="noopener">Dey's Photography</a>, <a href="https://memoriesbybarkha.com/three-months-baby-photography-gurgaon-delhi-ncr-packages/" target="_blank" rel="noopener">Memories by Barkha</a>, checked November 2026.</p>
    <div class="pr-foot"><p class="payerr" id="pr-err" role="alert" hidden></p><button class="btn main" id="plan-go" type="button"></button><p class="fine">One payment, GST included. UPI, card or netbanking.</p></div>`;
  $$('#plans .pk').forEach(b=>b.onclick=()=>{if(busy)return;prPick=b.dataset.code;prSync()});prSync();
  $('#pr-gift').onclick=()=>openGift();
  const fg=$('#fr-go');if(fg)fg.onclick=()=>{closeSheets();if(prAfter==='surprise')return;show('studio');setMode('one');scrollToSets()};
  $('#plan-go').onclick=buyPack;
  if(!loadRazorpay.ok&&S.cfg?.payments==='razorpay')loadRazorpay().catch(()=>{})}
function prSync(){const r=packRows().find(x=>x.code===prPick);$$('#plans .pk').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.code===prPick)));$$('#plans .pc-c').forEach(b=>b.classList.toggle('on',b.dataset.code===prPick));
  const b=$('#plan-go');b.disabled=false;b.className='btn '+(S.freeLeft?'dark':'main');b.textContent=`Get ${r.credits} photo${r.credits>1?'s':''} for ${rupee(r.price_minor/100)}`}
async function buyPack(){if(busy)return;const r=packRows().find(x=>x.code===prPick),b=$('#plan-go'),err=$('#pr-err'),before=S.balance;
  busy=true;b.disabled=true;b.classList.add('busy');b.textContent='Opening payment';err.hidden=true;
  const fail=m=>{busy=false;prSync();if(m){err.textContent=m;err.hidden=false}};
  const done=async()=>{b.classList.remove('busy');b.classList.add('paid');b.innerHTML='<svg><use href="#i-check"/></svg>Paid';
    for(let i=0;i<5;i++){await refreshMe();if(S.balance>before)break;await sleep(1500)}
    if(S.balance<=before){fail("We're confirming your payment. Your photos will appear within a few minutes. If money was taken and they don't, contact us.");return}
    busy=false;closeSheets('force');const got=S.balance-before;
    if(prAfter==='surprise'){if(sx.st==='shown'||sx.st==='failed')sxReset();sxRender()}else{show('studio');scrollToSets()}
    toast(`${got} photo${got>1?'s':''} added. Have fun`)};
  let order;try{order=await api('/api/b/checkout',{body:{pack:r.code}})}catch(e){fail(e.message);return}
  if(order.mode==='sandbox'){try{await api('/api/checkout/sandbox',{body:{orderId:order.orderId}});await done()}catch(e){fail(e.message)}return}
  try{await loadRazorpay()}catch(e){fail(e.message);return}
  b.textContent='Waiting for payment';
  const rz=new Razorpay({key:order.keyId,amount:order.amount,currency:order.currency,name:'Baby Shoot',description:order.description||`${r.credits} photos`,image:location.origin+'/baby/icons/icon-192.png',order_id:order.razorpayOrderId,
    prefill:{email:S.email||undefined},notes:{order_id:order.orderId},theme:{color:getComputedStyle(document.documentElement).getPropertyValue('--brand-deep').trim()||'#d63f74'},
    handler:async resp=>{b.textContent='Confirming payment';
      for(let i=0;i<3;i++){try{await api('/api/checkout/verify',{body:resp});break}catch(e){if(e.status&&e.status<500&&e.status!==0)break;await sleep(1500)}}
      await done()},
    modal:{ondismiss:()=>{if(busy&&!b.classList.contains('paid')&&b.textContent!=='Confirming payment')fail(null)},confirm_close:true}});
  rz.on('payment.failed',x=>{fail(x?.error?.description?`${x.error.description} No money was taken.`:"Payment didn't go through. No money was taken. Try again.")});
  rz.open()}
const dateOf=d=>new Date(d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
function renderHistory(){const h=$('#hist');
  if(!S.orders.length){h.innerHTML=`<p class="muted" style="font-size:15px">No payments yet.${S.freeLeft?' Your first photo is free, so it won\'t show here.':''}</p>`;return}
  h.innerHTML=`<div class="plist">${S.orders.map(x=>`<div class="prow"><span><b>${esc(x.name||x.credits+' photos')}</b><span>${dateOf(x.paidAt)}, ${timeOf(x.paidAt)}</span></span><span style="display:flex;flex-direction:column;align-items:flex-end"><span class="p">${rupee(x.total/100)}</span>${x.invoiceId?`<button class="inv" data-inv="${x.invoiceId}">Invoice</button>`:''}</span></div>`).join('')}</div><p class="fine" style="margin-top:12px">Each invoice shows the GST included in the price.</p>`;
  h.querySelectorAll('[data-inv]').forEach(b=>b.onclick=async()=>{const w=window.open('','_blank');try{const t=await token();const r=await fetch('/api/b/invoice/'+b.dataset.inv,{headers:{'Authorization':'Bearer '+t}});if(!r.ok)throw 0;const u=URL.createObjectURL(new Blob([await r.text()],{type:'text/html'}));if(w)w.location.href=u;else location.href=u}catch(e){w&&w.close();toast("Couldn't open the invoice. Try again.")}})}
function applyTheme(){const r=document.documentElement;if(S.prefs.theme==='auto')r.removeAttribute('data-theme');else r.setAttribute('data-theme',S.prefs.theme||'light')}
function savePrefs(){api('/api/b/me',{body:{prefs:{shape:S.prefs.shape,theme:S.prefs.theme,notify:!!S.prefs.notify,keep:!!S.prefs.keep}}}).catch(()=>{})}
function miniSeg(el,opts,key,after){el.innerHTML='';opts.forEach(([v,l])=>{const b=document.createElement('button');b.textContent=l;b.setAttribute('aria-pressed',String(S.prefs[key]===v));b.onclick=()=>{S.prefs[key]=v;$$('#'+el.id+' button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));savePrefs();after&&after(v)};el.append(b)})}
function renderPrefs(){miniSeg($('#pref-shape'),[['4:5','Post'],['1:1','Square'],['9:16','Story']],'shape',v=>toast(`New shoots start as ${SHAPE_NAME[v]}`));miniSeg($('#pref-theme'),[['light','Light'],['dark','Dark'],['auto','Phone']],'theme',applyTheme)}
renderPrefs();applyTheme();
$$('.row[role="switch"]').forEach(b=>b.onclick=()=>{const on=b.getAttribute('aria-checked')!=='true';if(on&&b.dataset.pref==='notify'){try{window.Notification&&Notification.requestPermission&&Notification.requestPermission().catch(()=>{})}catch(e){}}b.setAttribute('aria-checked',String(on));S.prefs[b.dataset.pref]=on;savePrefs();sync();toast(b.dataset[on?'on':'off'])});
$('#you-dl').onclick=()=>{const all=S.shoots.flatMap(doneOf);if(!all.length){toast('No photos yet. Make one in Studio');return}savePhotos(all)};
$('#you-del').onclick=()=>ask({title:'Delete your account?',body:"This erases your baby's photos, every shoot and your details. Invoices are kept for tax records, as the law requires. This can't be undone.",yes:'Delete',no:'Keep it',danger:true,onYes:async()=>{
  try{await api('/api/b/account',{method:'DELETE'})}catch(e){toast(e.message);return}
  try{await S.sb.auth.signOut({scope:'local'})}catch(e){}S.pick=null;S.mix=[];S.baby={name:'',age:''};signedOut();toast('Your account has been deleted')}});
$('#you-edit').onclick=()=>openBaby('you');
$('#you-out').onclick=()=>ask({title:'Sign out of Baby Shoot?',body:'Your photos and shoots stay safe in your account. Sign in again with the same email to see them.',yes:'Sign out',no:'Stay signed in',onYes:async()=>{try{await S.sb.auth.signOut()}catch(e){}signedOut()}});
$$('[data-go="baby"]').forEach(b=>{b.removeAttribute('data-go');b.addEventListener('click',()=>openBaby('studio'))});
document.addEventListener('click',e=>{const b=e.target.closest('[data-doc]');if(!b)return;location.assign('/'+({terms:'terms',privacy:'privacy',refund:'refunds'}[b.dataset.doc]||'terms'))});
function applyBusiness(){const b=S.cfg?.business||{};const wa=b.whatsapp,em=b.email;
  $('#help-wa-l').textContent=wa?'Message us on WhatsApp':'Contact us';
  $('#help-wa').onclick=()=>{if(wa)window.open(`https://wa.me/${wa}?text=${encodeURIComponent('Hi Baby Shoot, ')}`,'_blank');else location.assign('/contact')};
  const bl=$('#biz-line');if(bl)bl.textContent=b.legalName||'Contact and address';
  const help=$('#help-wa')?.querySelector('.lbl span');if(help&&!wa&&em)help.textContent=em}

/* ---------- confirm ---------- */
let onYes=null;
function ask(o){$('#cf-h').textContent=o.title;$('#cf-p').textContent=o.body;$('#cf-yes').textContent=o.yes;$('#cf-yes').className='btn '+(o.danger?'danger':'main');$('#cf-no').textContent=o.no||'Cancel';onYes=o.onYes;closeSheets('swap');openSheet('confirm')}
$('#cf-yes').onclick=()=>{const f=onYes;onYes=null;closeSheets();f&&f()};

function toast(m){const scr=$$('.screen').find(s=>!s.hidden);const base=$('.sheet.on')||(scr&&(scr.querySelector('.r-panel')||scr.querySelector('.dock')||scr.querySelector('.w-body')));$('#app').style.setProperty('--toast-b',((base?base.offsetHeight:40)+12)+'px');const x=$('#toast');x.textContent=m;x.classList.add('on');clearTimeout(window.__t);window.__t=setTimeout(()=>x.classList.remove('on'),2600)}

/* ---------- routing ---------- */
const H=[];let cur=null;
function hpush(e){H.push(e);try{history.pushState({d:H.length-1},'',e.t==='screen'?'#'+e.id:location.hash)}catch(x){}}
function show(id,o={}){$('#toast').classList.remove('on');$$('.screen').forEach(s=>s.hidden=s.id!==id);
  if(o.replace&&H.length){H[H.length-1]={t:'screen',id};try{history.replaceState({d:H.length-1},'','#'+id)}catch(x){}}
  else if(!o.back&&id!==cur){if(!H.length){H.push({t:'screen',id});try{history.replaceState({d:0},'','#'+id)}catch(x){}}else{if(o.root)H.forEach(e=>e.dead=true);hpush({t:'screen',id})}}
  cur=id;if(id==='studio'){sync();syncDock()}if(id==='shoots')renderShoots();if(id==='you')sync();if(id==='result')requestAnimationFrame(fitFrame);else{showRemaking();closeCompare()}}
addEventListener('popstate',e=>{const d=e.state&&e.state.d;if(d==null)return;
  while(H.length-1>d){const x=H.pop();if(x.t==='sheet'&&!x.dead)closeSheets('pop')}
  const top=H[H.length-1];if(top&&top.dead&&H.length>1){history.back();return}
  if($('.sheet.on')&&!(top&&top.t==='sheet'))closeSheets('pop');
  if(busy)return;
  if(!H.some(x=>x.t==='screen'&&!x.dead)){H[H.length-1]={t:'screen',id:cur};try{history.replaceState({d:H.length-1},'','#'+cur)}catch(x){}return}
  for(let i=H.length-1;i>=0;i--){if(H[i].t==='screen'&&!H[i].dead){if(H[i].id!==cur)show(H[i].id,{back:true});break}}});
document.addEventListener('click',e=>{const g=e.target.closest('[data-go]');if(g){closeSheets();show(g.dataset.go)}const t=e.target.closest('[data-toast]');if(t)toast(t.dataset.toast)});
document.addEventListener('contextmenu',e=>{if(e.target.closest('#app img, #app .tray, #app .r-frame, #app .ph-btn'))e.preventDefault()});
document.addEventListener('dragstart',e=>{if(e.target.tagName==='IMG')e.preventDefault()});
/* Photos veil when the app is hidden (app switcher previews, desktop capture tools) and on the Print Screen key. Browsers can't block screenshots outright. */
(function(){const veil=on=>document.documentElement.classList.toggle('veil',on);let tm;
  document.addEventListener('visibilitychange',()=>veil(document.hidden));
  if(matchMedia('(pointer:fine)').matches){addEventListener('blur',()=>{setTimeout(()=>{const a=document.activeElement;if(!(a&&a.tagName==='IFRAME'))veil(true)},0)});addEventListener('focus',()=>veil(false))}
  addEventListener('keyup',e=>{if(e.key==='PrintScreen'){veil(true);try{navigator.clipboard.writeText('')}catch(x){}clearTimeout(tm);tm=setTimeout(()=>veil(false),1500)}});
  addEventListener('keydown',e=>{if((e.metaKey&&e.shiftKey&&['3','4','5','s','S'].includes(e.key))||e.key==='PrintScreen'){veil(true);clearTimeout(tm);tm=setTimeout(()=>veil(false),1500)}});
})();
const net=()=>{$('#offline').hidden=navigator.onLine!==false};addEventListener('online',net);addEventListener('offline',net);net();
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&S.me)refreshMe()});
$('#offline').textContent="You're offline. Your shoot keeps going and will be here when you're back.";
renderChips();renderGrid();renderCounts();
boot();

/* a short burst of confetti in the brand colours, for the first photo ever */
function confetti(){if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;const c=document.createElement('canvas');c.className='confetti';document.body.append(c);
  const dpr=Math.min(2,devicePixelRatio||1),W=innerWidth,Hh=innerHeight;c.width=W*dpr;c.height=Hh*dpr;const x=c.getContext('2d');x.scale(dpr,dpr);
  const cols=['#ff99b7','#67c1dc','#ffd84d','#ffffff','#d63f74'];const ps=Array.from({length:140},()=>({x:W/2+(Math.random()-.5)*60,y:Hh*.35,vx:(Math.random()-.5)*11,vy:-Math.random()*12-4,r:Math.random()*6+4,c:cols[Math.random()*cols.length|0],a:Math.random()*6,va:(Math.random()-.5)*.3}));
  let f=0;const step=()=>{x.clearRect(0,0,W,Hh);ps.forEach(p=>{p.vy+=.32;p.vx*=.99;p.x+=p.vx;p.y+=p.vy;p.a+=p.va;x.save();x.translate(p.x,p.y);x.rotate(p.a);x.fillStyle=p.c;x.globalAlpha=Math.max(0,1-f/110);x.fillRect(-p.r/2,-p.r/4,p.r,p.r/2);x.restore()});if(++f<120)requestAnimationFrame(step);else c.remove()};step()}
