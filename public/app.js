(function(){
  const $ = s => document.querySelector(s);
  const DATE='(\\d{1,4}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{1,4})';
  const TIME='(\\d{1,2}[:.]\\d{2}(?:[:.]\\d{2})?)\\s*([AaPp]\\.?\\s?[Mm]\\.?)?';
  const RE_AND=new RegExp('^'+DATE+',?\\s+'+TIME+'\\s+[-\u2013]\\s+(.*)$');
  const RE_IOS=new RegExp('^\\[\\s*'+DATE+',?\\s+'+TIME+'\\s*\\]\\s+(.*)$');
  const MEDIA=/^(<media omitted>|<attached:.*>|(image|video|audio|sticker|gif|document|contact card|voice call) omitted|\u200e?.*\(file attached\))$/i;
  const COLORS=['#c0392b','#8e44ad','#2980b9','#16a085','#d35400','#27ae60','#b9770e','#c2185b'];

  let messages=[], senders=[], titleEdited=false, fallbackTitle='Chat';
  const MIME={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',mp4:'video/mp4',mov:'video/quicktime','3gp':'video/3gpp',webm:'video/webm',opus:'audio/ogg',ogg:'audio/ogg',m4a:'audio/mp4',mp3:'audio/mpeg',aac:'audio/aac',amr:'audio/amr',wav:'audio/wav',pdf:'application/pdf'};
  let zipMap=new Map(), urls=new Map();
  const MAX_EMBED=60*1048576, tick=()=>new Promise(r=>setTimeout(r,0));
  const _ld={};
  function need(n){
    if(_ld[n])return _ld[n];
    const g={jszip:'JSZip',h2c:'html2canvas'}[n],src={jszip:'/vendor/jszip.min.js',h2c:'/vendor/html2canvas.min.js'}[n];
    return _ld[n]=new Promise((res,rej)=>{
      if(window[g])return res();
      const s=document.createElement('script');s.src=src;s.onload=res;
      s.onerror=()=>{delete _ld[n];rej(new Error('Could not load '+g));};document.head.appendChild(s);
    });
  }
  function busy(on,t){const b=$('#busy');if(!b)return;b.hidden=!on;if(t)$('#busytxt').textContent=t;}
  let wmLogo='';
  async function ensureLogo(){
    if(wmLogo)return;
    try{const im=new Image();im.src='/img/logo-icon.png';await im.decode();const c=document.createElement('canvas');c.width=56;c.height=Math.round(56*im.naturalHeight/im.naturalWidth);c.getContext('2d').drawImage(im,0,0,c.width,c.height);wmLogo=c.toDataURL('image/png');}catch(e){}
  }
  const ext=n=>(n.split('.').pop()||'').toLowerCase();
  const kindOf=n=>{const m=MIME[ext(n)]||'';return m.startsWith('image')?'image':m.startsWith('video')?'video':m.startsWith('audio')?'audio':'file';};
  const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){io.unobserve(e.target);e.target._load();}}),{rootMargin:'600px'});
  function mediaInfo(t){
    const L=t.split('\n');
    for(let i=0;i<L.length;i++){
      const a=L[i].trim().match(/^(?:<attached:\s*(.+?)>|(.+?)\s*\(file attached\))$/i);
      if(a)return{file:(a[1]||a[2]).trim(),cap:L.filter((_,j)=>j!==i).join('\n').trim()};
    }
    return null;
  }
  function getUrl(name){
    const k=name.toLowerCase();
    if(!urls.has(k))urls.set(k,zipMap.get(k).async('uint8array').then(u=>URL.createObjectURL(new Blob([u],{type:MIME[ext(k)]||'application/octet-stream'}))));
    return urls.get(k);
  }
  function mediaNode(name,exp,ready,inline,c){
    const k=kindOf(name), w=el('div','media'+(!exp&&(k==='image'||k==='video')?' big':''));
    let node;
    if(k==='image'){node=el('img');node.alt=name;}
    else if(k==='file'){node=el('a','mfile','\u{1F4CE} '+name);node.download=name;}
    else{
      node=el(k,'mplay');node.controls=true;node.preload='metadata';
      w.appendChild(el('div','mph',(k==='audio'?'\u{1F3A4} Voice/audio: ':'\u{1F39E} Video: ')+name));
    }
    w.appendChild(node);
    const load=()=>getUrl(name).then(u=>{k==='file'?node.href=u:node.src=u;w.classList.remove('big');});
    if(inline){
      const ent=zipMap.get(name.toLowerCase()),sz=(ent&&ent._data&&ent._data.uncompressedSize)||0;
      if(k!=='image'&&sz>MAX_EMBED){w.replaceChildren(el('div','mph','\u26A0 Too large to embed ('+Math.round(sz/1048576)+' MB): '+name));if(c)c.skipped=(c.skipped||0)+1;return w;}
      if(c)c.bytes+=sz;
      const mime=MIME[ext(name)]||'application/octet-stream';
      ready.push(ent.async('blob').then(bl=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=()=>rej(r.error);r.readAsDataURL(new Blob([bl],{type:mime}));})).then(d=>{k==='file'?node.href=d:node.src=d;w.classList.remove('big');}).catch(()=>{}));
    }
    else if(exp){if(k==='image')ready.push(load().then(()=>node.decode().catch(()=>{})));}
    else{w._load=load;io.observe(w);}
    return w;
  }
  async function readZip(f){
    try{
      status('Opening zip...');await need('jszip');
      const z=await JSZip.loadAsync(f);
      const fs=Object.values(z.files).filter(e=>!e.dir&&!/__MACOSX|(^|\/)\._/.test(e.name));
      const tx=fs.find(e=>/\.txt$/i.test(e.name));
      if(!tx){status('No chat .txt file found in the zip.');busy(false);return;}
      let skipped=0;
      fs.forEach(e=>{if(e===tx)return;if(cpMedia)zipMap.set(e.name.split('/').pop().toLowerCase(),e);else skipped++;});
      const txt=await tx.async('string');await tick();
      load(txt,tx.name.split('/').pop());
      if(skipped)status($('#status').textContent+' Photos, voice notes and videos are not included on the Free plan.');
    }catch(e){status('Zip error: '+e.message);busy(false);}
  }
  function autoTitle(){
    if(titleEdited)return;
    const me=$('#me').value;
    $('#title').value=senders.length===2?(senders.find(s=>s!==me)||senders[0]):fallbackTitle;
  }

  const DEL=/^(this message was deleted|you deleted this message)\.?$/i, EDITED=/\s*<This message was edited>\s*$/i;
  const TOK=/```([\s\S]+?)```|(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)])|(?<!\w)\*([^*\n]+)\*(?!\w)|(?<!\w)_([^_\n]+)_(?!\w)|(?<!\w)~([^~\n]+)~(?!\w)/g;
  const isDel=m=>!m.system&&DEL.test(m.text.trim());
  function fillText(sp,text){
    let i=0,m;TOK.lastIndex=0;
    while((m=TOK.exec(text))){
      if(m.index>i)sp.appendChild(document.createTextNode(text.slice(i,m.index)));
      let n;
      if(m[2]){n=el('a',null,m[2]);n.href=m[2];n.target='_blank';n.rel='noopener noreferrer';}
      else if(m[1]!=null)n=el('code',null,m[1]);
      else if(m[3]!=null)n=el('b',null,m[3]);
      else if(m[4]!=null)n=el('i',null,m[4]);
      else n=el('s',null,m[5]);
      sp.appendChild(n);i=m.index+m[0].length;
    }
    if(i<text.length)sp.appendChild(document.createTextNode(text.slice(i)));
  }
  function chatInfo(){
    const box=$('#info');
    if(!messages.length){box.hidden=true;return;}
    const del={};let ed=0,media=0,rest=0,n=0;
    messages.forEach(m=>{
      if(m.system)return;n++;
      if(isDel(m))del[m.sender]=(del[m.sender]||0)+1;
      if(EDITED.test(m.text))ed++;
      if(MEDIA.test(m.text.trim())||mediaInfo(m.text))media++;
      if(m.restored)rest++;
    });
    const nd=Object.values(del).reduce((a,b)=>a+b,0);
    const rows=[['Messages',n],['Period',messages[0].date+' to '+messages[messages.length-1].date],['Media',media],['Edited',ed],['Deleted',nd+(nd?' ('+Object.entries(del).map(([k,v])=>k+' '+v).join(', ')+')':'')]];
    if(rest)rows.push(['Restored',rest]);
    box.replaceChildren(el('b',null,'Chat info'),...rows.map(r=>el('div',null,r[0]+': '+r[1])));box.hidden=false;
  }
  const readText=f=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=rej;r.readAsText(f,'utf-8');});
  async function mergeOld(f){
    if(!messages.length){status('Load your current chat first.');return;}
    let t;
    try{
      if(/\.zip$/i.test(f.name)){
        await need('jszip');const z=await JSZip.loadAsync(f);
        const e=Object.values(z.files).find(x=>!x.dir&&/\.txt$/i.test(x.name)&&!/__MACOSX|(^|\/)\._/.test(x.name));
        if(!e){status('No chat .txt found in that zip.');return;}
        t=await e.async('string');
      }else t=await readText(f);
    }catch(e){status('Could not read that file.');return;}
    const grp=(list,test)=>{const g=new Map();list.forEach(m=>{if(m.system||!test(m))return;const k=m.date+'|'+m.time+'|'+m.sender;if(!g.has(k))g.set(k,[]);g.get(k).push(m);});return g;};
    const olds=grp(parse(t),()=>true), dels=grp(messages,isDel), keeps=grp(messages,m=>!isDel(m));
    let n=0;
    dels.forEach((ds,k)=>{
      const have=new Set((keeps.get(k)||[]).map(m=>m.text));
      const cand=(olds.get(k)||[]).map(m=>m.text).filter(x=>!have.has(x)&&!DEL.test(x.trim()));
      if(cand.length===ds.length)ds.forEach((m,i)=>{m.text=cand[i];m.restored=true;n++;});
    });
    render();
    status(n?n+' deleted message(s) restored from the older export.':'No matching deleted messages found in that file.');
  }
  function clean(s){return s.replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g,'').replace(/[\u202f\u00a0]/g,' ');}

  function parse(text){
    const out=[]; let cur=null;
    for(const raw of text.replace(/\r/g,'').split('\n')){
      const line=clean(raw);
      const m=line.match(RE_AND)||line.match(RE_IOS);
      if(m){
        let time=m[2].replace(/^(\d{1,2}[:.]\d{2})[:.]\d{2}/,'$1');
        if(m[3]) time+=' '+m[3].toUpperCase().replace(/[.\s]/g,'');
        const rest=m[4];
        const i=rest.indexOf(': ');
        let sender=null,body=rest;
        if(i>0 && i<=60){sender=rest.slice(0,i);body=rest.slice(i+2);}
        cur={date:m[1],time:time,sender:sender,text:body,system:sender===null};
        out.push(cur);
      } else if(cur){
        cur.text+='\n'+line;
      }
    }
    return out;
  }

  function isoOf(s,fmt){
    const m=String(s).trim().match(/^(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})$/);
    if(!m)return '';
    let y,mo,d;
    if(m[1].length===4){y=+m[1];mo=+m[2];d=+m[3];}
    else{const a=+m[1],b=+m[2],c=+m[3];y=c<100?2000+c:c;if(fmt==='mdy'){mo=a;d=b;}else{d=a;mo=b;}}
    if(mo<1||mo>12||d<1||d>31)return '';
    return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');
  }
  function guessFmt(){
    let dm=0,md=0;
    new Set(messages.map(m=>m.date)).forEach(s=>{const x=String(s).trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-]\d{2,4}$/);if(x){if(+x[1]>12)dm=1;if(+x[2]>12)md=1;}});
    return md&&!dm?'mdy':'dmy';
  }
  function dateSetup(){
    const pick=$('#dfmt').value,fmt=pick==='auto'?guessFmt():pick;
    messages.forEach(m=>{m.iso=isoOf(m.date,fmt);});
    const isos=messages.map(m=>m.iso).filter(Boolean).sort();
    if(isos.length){$('#dfrom').min=$('#dto').min=isos[0];$('#dfrom').max=$('#dto').max=isos[isos.length-1];}
  }
  function visible(){
    const showSys=$('#showSys').checked,hideMedia=$('#hideMedia').checked,showDel=$('#showDel').checked;
    const df=$('#dfrom').value,dt=$('#dto').value,q=$('#q').value.trim().toLowerCase(),hasZip=zipMap.size;
    return messages.filter(m=>{
      if(m.system && !showSys) return false;
      if(!showDel&&isDel(m))return false;
      if((df||dt)&&m.iso){if(df&&m.iso<df)return false;if(dt&&m.iso>dt)return false;}
      if(q&&!(m.text+' '+(m.sender||'')).toLowerCase().includes(q))return false;
      if(!m.system && hideMedia){const t=m.text.trim(),mi=hasZip&&mediaInfo(t);if(MEDIA.test(t)||(mi&&!mi.cap))return false;}
      return true;
    });
  }

  function colorFor(name){let h=0;for(const c of name)h=(h*31+c.charCodeAt(0))>>>0;return COLORS[h%COLORS.length];}
  function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}

  function newCtx(exportMode,inline){return{me:$('#me').value,showTime:$('#showTime').checked,group:senders.length>2,exportMode:!!exportMode,inline:!!inline,ready:[],lastDate:null,lastSender:null,bytes:0,skipped:0};}
  function addMsgs(box,list,c){
    const me=c.me,showTime=c.showTime,group=c.group,exportMode=c.exportMode,inline=c.inline,ready=c.ready;
  for(const m of list){
    if(m.date!==c.lastDate){box.appendChild(el('div','day',m.date));c.lastDate=m.date;c.lastSender=null;}
    if(m.system){box.appendChild(el('div','sys',m.text));c.lastSender=null;continue;}
    const mine=m.sender===me, cont=c.lastSender===m.sender;
    const b=el('div','b '+(mine?'me':'them')+(cont?' cont':'')+(isDel(m)?' del':'')+(m.restored?' rest':''));
    if(group && !mine && !cont){const w=el('div','who',m.sender);w.style.color=colorFor(m.sender);b.appendChild(w);}
    const mi=zipMap.size?mediaInfo(m.text):null;
    if(mi&&zipMap.has(mi.file.toLowerCase())){
      b.appendChild(mediaNode(mi.file,exportMode,ready,inline,c));
      if(mi.cap){const c=el('span','txt');fillText(c,mi.cap);c.setAttribute('dir','auto');b.appendChild(c);}
    }else{
      const ed=EDITED.test(m.text),body=m.text.replace(EDITED,''),emo=[...body.matchAll(/\p{Extended_Pictographic}/gu)].length;
      const onlyEmo=emo&&emo<=3&&!body.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\s]/gu,'');
      const t=el('span','txt'+(MEDIA.test(m.text.trim())?' media':'')+(onlyEmo?' emo':''));
      if(isDel(m))t.appendChild(document.createTextNode('\u{1F6AB} '));
      fillText(t,body);t.setAttribute('dir','auto');b.appendChild(t);
      if(m.restored)b.appendChild(el('span','ed','restored from earlier export'));
      if(ed)b.appendChild(el('span','ed','edited'));
    }
    if(showTime) b.appendChild(el('span','tm',m.time));
    box.appendChild(b);
    c.lastSender=m.sender;
  }
  }
  function wmEls(root){
    const L=wmLogo||'/img/logo-icon.png',w=el('div','cpwm');w.setAttribute('aria-hidden','true');
    for(let i=0;i<60;i++){const t=el('i'),im=el('img');im.src=L;im.alt='';t.appendChild(im);t.appendChild(document.createTextNode('Chat Printer'));w.appendChild(t);}
    const f=el('div','cpwmf'),im2=el('img');im2.src=L;im2.alt='';f.appendChild(im2);
    f.appendChild(document.createTextNode('Made with Chat Printer \u00b7 Free preview: first '+FREE_PREVIEW_MESSAGES+' messages'));
    root.appendChild(f);root.appendChild(w);root.classList.add('free');
  }
  function buildChat(list,exportMode,inline){
    const c=newCtx(exportMode,inline),me=c.me,group=c.group;
    const title=$('#title').value.trim()||'Chat';
    const root=el('div','chat '+($('#theme').value==='dark'?'dark':'')+(exportMode?' export':''));
    const head=el('div','chat-head');
    head.appendChild(el('div','avatar',(title[0]||'C').toUpperCase()));
    const ht=el('div');
    ht.appendChild(el('div','t',title));
    if(group){const names=senders.filter(s=>s!==me).concat(senders.includes(me)?['You']:[]).join(', ');ht.appendChild(el('div','s',names.length>90?names.slice(0,88)+'\u2026':names));}
    head.appendChild(ht); root.appendChild(head);
    const box=el('div','msgs'); root.appendChild(box);

    addMsgs(box,list,c);
    if(cpPreviewLimit)wmEls(root);
    root._ready=c.ready;root._box=box;root._c=c;return root;
  }

  let rTok=0;
  function render(){
    const stage=$('#stage');
    if(!messages.length){busy(false);return;}
    io.disconnect();chatInfo();
    const list=visible(),tok=++rTok;
    if(!list.length){$('#shown').textContent='';stage.replaceChildren(el('div','empty','No messages match your filters.'));busy(false);return;}
    // The preview only keeps a page of messages in the page at a time and adds more as you scroll,
    // so very long chats stay smooth. PDF, PNG and HTML exports always include every message.
    const PAGE=300,node=buildChat(list.slice(0,PAGE),false);let i=PAGE;
    stage.replaceChildren(node);busy(false);
    const lbl=()=>{$('#shown').textContent=(list.length===messages.length?'':'Showing '+list.length+' of '+messages.length+' messages. ')+(i<list.length?'Preview shows '+i+' of '+list.length+' - scroll down for more. Exports include everything.':'');};
    lbl();
    if(i<list.length){
      const box=node._box;
      box.addEventListener('scroll',()=>{
        if(tok!==rTok||i>=list.length)return;
        if(box.scrollTop+box.clientHeight>box.scrollHeight-900){addMsgs(box,list.slice(i,i+PAGE),node._c);i+=PAGE;lbl();}
      },{passive:true});
    }
  }

  function status(t){$('#status').textContent=t;}

  function load(text,name){
    messages=parse(text);
    let truncated=false;
    if(cpPreviewLimit&&messages.length>cpPreviewLimit){messages=messages.slice(0,cpPreviewLimit);truncated=true;}
    if(!messages.length){
      $('#stage').replaceChildren(el('div','empty','No WhatsApp messages found. Make sure this is the .txt file from "Export chat".'));
      $('#pdf').disabled=$('#png').disabled=$('#html').disabled=true;$('#me').disabled=true;
      $('#info').hidden=true;status('Could not recognise the chat format.');busy(false);return;
    }
    const counts={};
    messages.forEach(m=>{if(m.sender)counts[m.sender]=(counts[m.sender]||0)+1;});
    senders=Object.keys(counts).sort((a,b)=>counts[b]-counts[a]);
    const sel=$('#me'); sel.replaceChildren();
    senders.forEach(s=>{const o=document.createElement('option');o.value=s;o.textContent=s+' ('+counts[s]+')';sel.appendChild(o);});
    sel.disabled=false;
    titleEdited=false; fallbackTitle=(name||'Chat').replace(/^WhatsApp Chat (with|-) /i,'').replace(/\.txt$/i,'');
    autoTitle();dateSetup();
    $('#pdf').disabled=$('#png').disabled=$('#html').disabled=false;
    status(messages.length+' messages, '+senders.length+' people, '+zipMap.size+' media. Pick your name under "My name".'+(truncated?' Free export: showing the first '+FREE_PREVIEW_MESSAGES+' messages only, not the full chat.':''));
    if(cpPreviewLimit&&!wmLogo)ensureLogo().then(()=>render());
    render();
  }

  function readFile(f){
    if(!f)return;
    $('#fname').textContent=f.name;
    if(cpPass!==f){cpGate(f).then(ok=>{if(ok){cpPass=f;readFile(f);}});return;}cpPass=null;cpCommitted=false;
    urls.forEach(p=>p.then(u=>URL.revokeObjectURL(u)));urls=new Map();zipMap=new Map();
    busy(true,'Reading '+f.name+'...');
    if(/\.zip$/i.test(f.name)){readZip(f);return;}
    const r=new FileReader();
    r.onerror=()=>{status('Could not read that file.');busy(false);};
    r.onload=async()=>{await tick();load(String(r.result),f.name);};
    r.readAsText(f,'utf-8');
  }

  const drop=$('#drop'),file=$('#file');
  drop.addEventListener('click',()=>file.click());
  drop.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();file.click();}});
  file.addEventListener('change',()=>readFile(file.files[0]));
  ['dragover','dragenter'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('over');}));
  ['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('over');}));
  drop.addEventListener('drop',e=>readFile(e.dataTransfer.files[0]));
  ['pointerenter','focus'].forEach(ev=>drop.addEventListener(ev,()=>need('jszip').catch(()=>{}),{once:true}));

  ['me','theme','showTime','showSys','hideMedia'].forEach(id=>$('#'+id).addEventListener('change',()=>{if(id==='me')autoTitle();render();}));
  $('#title').addEventListener('input',()=>{titleEdited=true;render();});

  $('#pdf').addEventListener('click',async()=>{
    status('Preparing PDF...');busy(true,'Preparing PDF...');await tick();
    try{
      if(cpPreviewLimit)await ensureLogo();
      const node=buildChat(visible(),true);
      $('#stage').replaceChildren(node);
      await Promise.all(node._ready);
    }finally{busy(false);}
    status('');
    const done=()=>{window.removeEventListener('afterprint',done);commitOnce();};
    window.addEventListener('afterprint',done);window.print();
  });
  window.addEventListener('afterprint',render);
  $('#dfrom').addEventListener('change',render);$('#dto').addEventListener('change',render);
  $('#dfmt').addEventListener('change',()=>{if(messages.length){dateSetup();render();}});
  $('#dclear').addEventListener('click',()=>{$('#dfrom').value=$('#dto').value='';render();});
  $('#showDel').addEventListener('change',render);
  $('#addold').addEventListener('click',()=>$('#file2').click());
  $('#file2').addEventListener('change',e=>{const f=e.target.files[0];e.target.value='';if(f)mergeOld(f);});
  let qt;$('#q').addEventListener('input',()=>{clearTimeout(qt);qt=setTimeout(render,250);});

  /* ---- settings come from config.js (public values) ---- */
  const CFG=window.CHATPRINTER||{};
  const APPWRITE_ENDPOINT=CFG.endpoint||'https://cloud.appwrite.io/v1', APPWRITE_PROJECT_ID=CFG.projectId||'YOUR-PROJECT-ID', FUNCTION_ID=CFG.functionId||'YOUR-FUNCTION-ID';
  const SUPPORT_EMAIL=CFG.supportEmail||'support@yourdomain.com', PAY_NUMBER=CFG.payNumber||'', WA=CFG.whatsapp||'';
  const MB=1048576, GB=1024*MB;
  const FREE_PREVIEW_MESSAGES=50;
  const PLANS={
    free:{name:'Free',price:0,pts:['1 export, once per account','Text only: no photos, voice notes or videos','First '+FREE_PREVIEW_MESSAGES+' messages only, not the full chat','PDF, PNG and HTML export']},
    paid:{name:'Pay per export',price:100,hot:1,pts:['Full chat, every message','Photos, voice notes and videos included','One payment unlocks one export','No subscription \u2014 pay again only when you export again']}
  };
  const PAYNUM=Object.assign({JazzCash:PAY_NUMBER,Easypaisa:PAY_NUMBER,SadaPay:PAY_NUMBER},CFG.payNumbers||{});
  const PRICE_TABLE=CFG.prices||{PKR:{paid:100},USD:{paid:1.49},EUR:{paid:1.49},GBP:{paid:1.19},SAR:{paid:5.99},AED:{paid:5.99},CNY:{paid:10},INR:{paid:99}};
  const PRICES_PAID=PRICE_TABLE.PKR.paid;
  const CURNAMES={PKR:'Pakistani rupee',USD:'US dollar',EUR:'Euro',GBP:'British pound',SAR:'Saudi riyal',AED:'UAE dirham',CNY:'Chinese yuan',INR:'Indian rupee'};
  const fmtMoney=(c,n)=>{try{return new Intl.NumberFormat('en',{style:'currency',currency:c,minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2}).format(n);}catch(e){return c+' '+n;}};
  const lsGet=k=>{try{return localStorage.getItem(k);}catch(e){return null;}}, lsSet=(k,v)=>{try{localStorage.setItem(k,v);}catch(e){}};
  const tzGuess=()=>{let z='';try{z=Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch(e){}return z==='Asia/Karachi'?'PKR':z==='Asia/Riyadh'?'SAR':z==='Asia/Dubai'?'AED':z==='Asia/Shanghai'?'CNY':z==='Asia/Kolkata'||z==='Asia/Calcutta'?'INR':z==='Europe/London'?'GBP':/^Europe\//.test(z)?'EUR':'USD';};
  let cur=PRICE_TABLE[lsGet('cp_cur')]?lsGet('cp_cur'):tzGuess(), curNote='';
  const AW=window.Appwrite, awOk=!!AW&&!APPWRITE_PROJECT_ID.startsWith('YOUR-')&&!FUNCTION_ID.startsWith('YOUR-');
  const client=awOk?new AW.Client().setEndpoint(APPWRITE_ENDPOINT).setProject(APPWRITE_PROJECT_ID):null;
  const account=client&&new AW.Account(client), fns=client&&new AW.Functions(client);
  let user=null,st=null,cpPass=null,otpUser=null,cpErr='',cpMedia=false,cpPreviewLimit=0,cpMode='',cpCommitted=false,needPw=false,loading=true,pendScroll=null,resetCtx=null,aTab='pay',uOff=0;
  const cpFmt=n=>n>=GB?(n/GB).toFixed(1)+' GB':Math.round(n/MB)+' MB';
  const amsg=t=>{$('#aus').textContent=t;}, say=(s,t)=>{$(s).textContent=t;};
  const initials=n=>((n||'?').trim().split(/\s+/).map(x=>x[0]).join('').slice(0,2)||'?').toUpperCase();
  const fmtDate=iso=>{try{return new Date(iso).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});}catch(e){return '';}};
  const shortDate=iso=>{try{return new Date(iso).toLocaleDateString(undefined,{day:'numeric',month:'short'});}catch(e){return '';}};
  const EYE_ON='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.9 17.9A10.9 10.9 0 0112 20C5 20 1 12 1 12a18.5 18.5 0 015.1-5.9M9.9 4.2A10.7 10.7 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.2 3.2M1 1l22 22"/><path d="M14.1 14.1a3 3 0 11-4.2-4.2"/></svg>';
  const COMMON=['password','123456','12345678','qwerty','abc123','111111','iloveyou','admin','welcome','letmein','pakistan','whatsapp','chatprinter','1234567890','qwertyuiop','000000','123123','dragon','monkey','football'];
  function pwCheck(p,email){
    const low=p.toLowerCase(),local=(email||'').split('@')[0].toLowerCase();
    const kinds=[/[a-z]/,/[A-Z]/,/\d/,/[^A-Za-z0-9]/].filter(r=>r.test(p)).length;
    let s=(p.length>=8?1:0)+(p.length>=12?1:0)+(p.length>=16?1:0)+(kinds>=3?1:0)+(kinds===4?1:0);
    const bad=COMMON.some(c=>low.includes(c))||(local.length>=3&&low.includes(local))||/(.)\1{3,}/.test(p)||/(0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf|zxcv)/i.test(p);
    if(bad)s=Math.min(s,1);
    const tips=[];
    if(p.length<12)tips.push('use 12 or more characters');
    if(!/[a-z]/.test(p)||!/[A-Z]/.test(p))tips.push('mix upper and lower case');
    if(!/\d/.test(p))tips.push('add a number');
    if(!/[^A-Za-z0-9]/.test(p))tips.push('add a symbol');
    if(bad)tips.push('avoid common words, your name or email, repeated or sequential characters');
    const label=p.length===0?'':s<=1?'Too weak':s===2?'Fair':s<=4?'Good':'Strong';
    const ok=p.length>=8&&s>=3&&!bad;
    return{score:s,label,ok,tips,msg:'Choose a stronger password: '+(tips.join(', ')||'make it longer')+'.'};
  }
  function genPw(){
    const sets=['abcdefghijkmnopqrstuvwxyz','ABCDEFGHJKLMNPQRSTUVWXYZ','23456789','!@#$%^&*-_+=?'],all=sets.join(''),r=new Uint32Array(40);
    crypto.getRandomValues(r);
    const out=sets.map((s,i)=>s[r[i]%s.length]);
    for(let i=4;i<18;i++)out.push(all[r[i]%all.length]);
    for(let i=out.length-1;i>0;i--){const k=r[20+i]%(i+1);[out[i],out[k]]=[out[k],out[i]];}
    return out.join('');
  }
  function enhancePw(){
    document.querySelectorAll('input[type=password]').forEach(inp=>{
      const w=document.createElement('div');w.className='pwrap';inp.parentNode.insertBefore(w,inp);w.appendChild(inp);
      const b=document.createElement('button');b.type='button';b.className='eye';b.setAttribute('aria-label','Show password');b.innerHTML=EYE_ON;
      b.addEventListener('click',()=>{const show=inp.type==='password';inp.type=show?'text':'password';b.innerHTML=show?EYE_OFF:EYE_ON;b.setAttribute('aria-label',show?'Hide password':'Show password');});
      w.appendChild(b);
      if(inp.dataset.strength===undefined)return;
      const m=document.createElement('div');m.className='pwmeter';m.appendChild(document.createElement('i'));
      const hint=document.createElement('div');hint.className='pwhint';hint.textContent='Use 12 or more characters with upper and lower case, a number and a symbol.';
      const g=document.createElement('button');g.type='button';g.className='alt sm gen';g.textContent='Suggest a strong password';
      w.after(m,hint,g);
      inp.addEventListener('input',()=>{
        const c=pwCheck(inp.value,user&&user.email);
        m.firstChild.style.width=(c.score/5*100)+'%';m.dataset.lv=String(c.label);
        hint.textContent=inp.value?(c.label+(c.ok?'. Looks good.':'. '+c.tips.join(', ')+'.')):'Use 12 or more characters with upper and lower case, a number and a symbol.';
      });
      g.addEventListener('click',()=>{
        const v=genPw(),peer=$('#'+inp.dataset.peer);inp.value=v;if(peer)peer.value=v;
        inp.type='text';if(peer)peer.type='text';inp.dispatchEvent(new Event('input'));
      });
    });
  }
  function setCur(c,save){
    if(!PRICE_TABLE[c])return;
    cur=c;if(save)lsSet('cp_cur',c);
    ['curpick','curpick2','pref_cur'].forEach(id=>{const s=document.getElementById(id);if(s)s.value=c;});
    ['curnote','curnote2'].forEach(id=>{const n=document.getElementById(id);if(n)n.textContent=curNote;});
    planCards($('#plans'),true);planCards($('#planprev'),false);
  }
  async function detectCur(){
    if(lsGet('cp_cur')||!account)return;
    try{
      const l=await new AW.Locale(client).get(),cc=l.countryCode;
      const c=cc==='PK'?'PKR':cc==='GB'?'GBP':l.eu?'EUR':cc==='SA'?'SAR':cc==='AE'?'AED':cc==='CN'?'CNY':cc==='IN'?'INR':'USD';
      curNote=l.country?'Detected location: '+l.country+'.':'';setCur(c,false);
    }catch(e){}
  }
  function paintAv(node,u){
    node.replaceChildren();
    const a=u&&u.prefs&&u.prefs.avatar;
    if(a&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(a)){const i=document.createElement('img');i.src=a;i.alt='';node.appendChild(i);}
    else node.textContent=u?initials(u.name||u.email):'?';
  }
  async function api(action,data){
    try{
      const ex=await fns.createExecution({functionId:FUNCTION_ID,body:JSON.stringify(Object.assign({action},data||{})),async:false,xpath:'/',method:'POST',headers:{'content-type':'application/json'}});
      return JSON.parse(ex.responseBody||'{}');
    }catch(e){return{ok:false,reason:'Could not reach the server.'};}
  }
  function go(view,scrollId){pendScroll=scrollId||null;if((location.hash||'#home')==='#'+view)route();else location.hash=view;}
  function receipt(x){
    const w=window.open('','_blank');if(!w)return;
    const d=w.document,amt=fmtMoney(x.currency||'PKR',(x.amountCents||0)/100);
    d.title='Chat Printer receipt';
    const st=d.createElement('style');st.textContent='body{font-family:system-ui,sans-serif;max-width:520px;margin:40px auto;padding:0 20px;color:#111b21}h1{font-size:22px;color:#075e54;margin:0 0 4px}small{color:#667781}table{width:100%;border-collapse:collapse;margin-top:18px}td{padding:9px 0;border-bottom:1px solid #ddd}td:first-child{color:#667781;width:40%}';
    d.head.appendChild(st);
    const h=d.createElement('h1');h.textContent='Chat Printer';const s=d.createElement('small');s.textContent='Payment receipt';
    const t=d.createElement('table');
    [['Item',(x.credits||1)+' export credit'+((x.credits||1)>1?'s':'')],['Amount',amt],['Method',x.method||''],['Transaction ID',x.tid||''],['Date',fmtDate(x.created)],['Account',(user&&(user.email||user.name))||''],['Status',x.status]].forEach(([a,b])=>{const r=d.createElement('tr'),c1=d.createElement('td'),c2=d.createElement('td');c1.textContent=a;c2.textContent=b;r.append(c1,c2);t.appendChild(r);});
    d.body.append(h,s,t);w.focus();setTimeout(()=>w.print(),100);
  }
  async function loadPay(){
    const r=await api('my_payments');
    if(!r.ok||!r.rows.length)return;
    $('#mypay').replaceChildren(...r.rows.map(x=>{
      const d=el('div','arow'),m=el('div','grow');
      m.append(el('b',null,(x.credits||1)+' export credit'+((x.credits||1)>1?'s':'')),el('small',null,fmtMoney(x.currency||'PKR',(x.amountCents||0)/100)+' \u00b7 '+(x.method||'')+' \u00b7 TID '+(x.tid||'')+' \u00b7 '+shortDate(x.created)));
      d.append(m,el('span','chip '+x.status,x.status));
      if(x.status==='approved'){const b=el('button','alt sm','Receipt');b.addEventListener('click',()=>receipt(x));d.appendChild(b);}
      return d;
    }));
  }
  function cpBar(){
    const signed=!!user;let t,P=null;
    $('#navtxt').textContent=signed?(user.name||'Account').split(' ')[0]:'Sign in';
    paintAv($('#hav'),user);
    $('#navadmin').hidden=!(st&&st.is_admin);
    $('#authbox').hidden=signed;$('#dash').hidden=!signed;
    if(!account)t='Sign-in is not configured yet.';
    else if(!user)t='Sign in to use the converter.';
    else if(!st)t=cpErr||'Loading your account...';
    else{
      const credits=st.credits||0;
      t=credits>0?(credits+' export credit'+(credits>1?'s':'')+' \u00b7 full chat with media'):(st.free_used?'Free export used \u00b7 buy a credit for PKR '+PRICES_PAID+' to export again':'1 free export available \u00b7 first '+FREE_PREVIEW_MESSAGES+' messages, text only');
    }
    $('#plantext').textContent=t;
    if(!signed)return;
    paintAv($('#avbig'),user);paintAv($('#avprev'),user);
    $('#pname2').textContent=user.name||'Add your name';$('#pemail').textContent=user.email||'Signed in without an email';
    const credits=st?st.credits||0:0;
    const b=$('#pbadge');b.textContent=st?(credits>0?credits+' credit'+(credits>1?'s':''):'Free'):'...';b.className='badge '+(credits>0?'paid':'free');
    $('#pexp').textContent='';
    $('#finish').hidden=!needPw;
    $('#pwcard').hidden=!user.email;$('#pw_oldrow').hidden=!user.passwordUpdate;$('#pw_h').textContent=user.passwordUpdate?'Change password':'Set a password';
    if(document.activeElement!==$('#pf_name'))$('#pf_name').value=user.name||'';
    if(document.activeElement!==$('#pf_phone'))$('#pf_phone').value=(user.prefs&&user.prefs.phone)||'';
    $('#pf_email').value=user.email||'(none)';
    const u=$('#usage');u.replaceChildren();
    if(st){
      [['Export credits',String(credits)],['Free export',st.free_used?'Already used':'Available (first '+FREE_PREVIEW_MESSAGES+' messages, text only)'],['Price per credit','PKR '+PRICES_PAID+' (full chat with media)']].forEach(([a,c])=>{const r=el('div','fact');r.append(el('span',null,a),el('span',null,c));u.appendChild(r);});
    }
  }
  async function cpRefresh(){
    user=null;st=null;
    if(account){try{user=await account.get();}catch(e){user=null;}}
    cpBar();
    if(user){
      st=await api('status');
      if(!st.ok){cpErr=st.reason||'Could not load your plan.';st=null;}else cpErr='';
      cpBar();loadPay();loadSessions();
      if(user.prefs&&PRICE_TABLE[user.prefs.currency]&&user.prefs.currency!==cur)setCur(user.prefs.currency,false);
      if(st&&st.is_admin){atab(aTab);if(st.setup_needed)say('#adm','The database is not set up yet. Open the Database tab and press "Run database setup".');}
    }
    loading=false;route();
  }
  // The credit / free export is only used up once an export has really been produced.
  async function commitOnce(){
    if(cpCommitted||!cpMode)return;
    cpCommitted=true;
    try{const r=await api('commit',{mode:cpMode});if(!r||!r.ok)cpCommitted=false;}catch(e){cpCommitted=false;}
    try{cpRefresh();}catch(e){}
  }
  async function cpGate(f){
    if(!account){status('Sign-in is not configured yet.');return false;}
    if(!user){status('Please sign in first.');location.hash='account';return false;}
    if(needPw){status('Please finish your account first: set a password on the Account page.');location.hash='account';return false;}
    const r=await api('begin',{size:f.size});
    cpMedia=!!r.media;cpPreviewLimit=r.preview_messages||0;cpMode=r.ok?(r.mode||''):'';
    cpRefresh();
    if(!r.ok){status(r.reason||'Could not check your plan. Try again.');return false;}
    return true;
  }
  function showPane(n){
    ['paneIn','paneUp','paneForgot','paneReset'].forEach(x=>{$('#'+x).hidden=x!==n;});
    $('#tabin').classList.toggle('on',n!=='paneUp');$('#tabup').classList.toggle('on',n==='paneUp');amsg('');
  }
  $('#tabin').addEventListener('click',()=>showPane('paneIn'));
  $('#tabup').addEventListener('click',()=>showPane('paneUp'));
  $('#backin').addEventListener('click',()=>showPane('paneIn'));
  $('#goforgot').addEventListener('click',e=>{e.preventDefault();showPane('paneForgot');});
  $('#doin').addEventListener('click',async()=>{
    const e=$('#li_email').value.trim(),p=$('#li_pass').value;
    if(!account)return amsg('Sign-in is not configured yet.');
    if(!/^\S+@\S+\.\S+$/.test(e)||!p)return amsg('Enter your email and password.');
    try{await account.createEmailPasswordSession({email:e,password:p});amsg('');$('#li_pass').value='';needPw=false;await cpRefresh();location.hash='home';}
    catch(err){amsg(err&&err.code===401?'Wrong email or password. If you signed up with a code, use "Forgot password?" to set one.':'Could not sign in: '+((err&&err.message)||'network error'));}
  });
  $('#sendotp').addEventListener('click',async()=>{
    const v=$('#su_email').value.trim();
    if(!account)return amsg('Sign-in is not configured yet.');
    if(!/^\S+@\S+\.\S+$/.test(v))return amsg('Enter a valid email address.');
    try{
      const t=await account.createEmailToken({userId:AW.ID.unique(),email:v});
      otpUser=t.userId;$('#otpbox').hidden=false;amsg('Code sent. Check your email (and the spam folder).');
    }catch(e){amsg('Could not send the code: '+((e&&e.message)||'network error'));}
  });
  $('#verify').addEventListener('click',async()=>{
    const t=$('#acode').value.trim();
    if(!account||!otpUser||!t)return;
    try{
      await account.createSession({userId:otpUser,secret:t});
      amsg('');otpUser=null;$('#otpbox').hidden=true;$('#acode').value='';
      await cpRefresh();needPw=!!user&&!user.passwordUpdate;cpBar();location.hash='account';
    }catch(e){amsg('Invalid or expired code.');}
  });
  $('#dofp').addEventListener('click',async()=>{
    const e=$('#fp_email').value.trim();
    if(!account)return amsg('Sign-in is not configured yet.');
    if(!/^\S+@\S+\.\S+$/.test(e))return amsg('Enter a valid email address.');
    try{await account.createRecovery({email:e,url:location.origin+'/?mode=reset'});}catch(err){}
    amsg('If an account exists for this email, a reset link is on its way. Check your spam folder too.');
  });
  $('#dors').addEventListener('click',async()=>{
    const p=$('#rs_pw').value,p2=$('#rs_pw2').value;
    const pc=pwCheck(p,'');if(!pc.ok)return amsg(pc.msg);
    if(p!==p2)return amsg('The two passwords do not match.');
    if(!resetCtx)return amsg('This reset link is not valid. Request a new one.');
    try{await account.updateRecovery({userId:resetCtx.uid,secret:resetCtx.sec,password:p});resetCtx=null;$('#rs_pw').value=$('#rs_pw2').value='';showPane('paneIn');amsg('Password updated. Sign in with your new password.');}
    catch(e){amsg('This link has expired or is invalid. Request a new one.');}
  });
  const social=p=>()=>{if(!account)return amsg('Sign-in is not configured yet.');account.createOAuth2Token({provider:AW.OAuthProvider[p],success:location.origin+'/',failure:location.origin+'/?auth=failed'});};
  $('#gbtn').addEventListener('click',social('Google'));
  $('#fbtn').addEventListener('click',social('Facebook'));
  $('#hbtn').addEventListener('click',social('Github'));
  $('#tbtn').addEventListener('click',social('Tiktok'));
  $('#signout').addEventListener('click',async()=>{try{if(account)await account.deleteSession({sessionId:'current'});}catch(e){}needPw=false;await cpRefresh();location.hash='home';});
  $('#signoutall').addEventListener('click',async()=>{try{if(account)await account.deleteSessions();}catch(e){}needPw=false;await cpRefresh();location.hash='home';});
  $('#pf_save').addEventListener('click',async()=>{
    const n=$('#pf_name').value.trim(),ph=$('#pf_phone').value.trim().replace(/[\s-]/g,'');
    if(!user)return;
    if(!n)return say('#pf_s','Enter your name.');
    if(ph&&!/^\+?\d{10,15}$/.test(ph))return say('#pf_s','Phone must be 10 to 15 digits, for example +923001234567.');
    try{
      if(n!==user.name)await account.updateName({name:n});
      await account.updatePrefs({prefs:Object.assign({},user.prefs||{},{phone:ph})});
      say('#pf_s','Saved.');await cpRefresh();
    }catch(e){say('#pf_s','Could not save: '+((e&&e.message)||'error'));}
  });
  $('#pw_save').addEventListener('click',async()=>{
    const o=$('#pw_old').value,n=$('#pw_new').value,n2=$('#pw_new2').value;
    if(!user)return;
    const pc=pwCheck(n,user.email);if(!pc.ok)return say('#pw_s',pc.msg);
    if(n!==n2)return say('#pw_s','The two passwords do not match.');
    if(user.passwordUpdate&&!o)return say('#pw_s','Enter your current password.');
    try{
      await account.updatePassword(user.passwordUpdate?{password:n,oldPassword:o}:{password:n});
      needPw=false;$('#pw_old').value=$('#pw_new').value=$('#pw_new2').value='';say('#pw_s','Password saved.');await cpRefresh();
    }catch(e){say('#pw_s',e&&e.code===401?'The current password is wrong.':'Could not save: '+((e&&e.message)||'error'));}
  });
  function shrink(file){
    return new Promise((res,rej)=>{
      if(!/^image\//.test(file.type))return rej(new Error('Choose an image file.'));
      const url=URL.createObjectURL(file),img=new Image();
      img.onload=()=>{const s=Math.min(img.width,img.height),c=document.createElement('canvas');c.width=c.height=160;c.getContext('2d').drawImage(img,(img.width-s)/2,(img.height-s)/2,s,s,0,0,160,160);URL.revokeObjectURL(url);res(c.toDataURL('image/jpeg',0.82));};
      img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('Could not read that image.'));};
      img.src=url;
    });
  }
  $('#pf_pick').addEventListener('click',()=>$('#pf_photo').click());
  $('#pf_photo').addEventListener('change',async e=>{
    const f=e.target.files[0];e.target.value='';
    if(!f||!user)return;
    try{const d=await shrink(f);await account.updatePrefs({prefs:Object.assign({},user.prefs||{},{avatar:d})});say('#pf_s','Photo updated.');await cpRefresh();}
    catch(err){say('#pf_s',(err&&err.message)||'Could not update the photo.');}
  });
  $('#pf_rm').addEventListener('click',async()=>{
    if(!user)return;const p=Object.assign({},user.prefs||{});delete p.avatar;
    try{await account.updatePrefs({prefs:p});say('#pf_s','Photo removed.');await cpRefresh();}catch(err){say('#pf_s','Could not remove the photo.');}
  });
  const csvCell=v=>{let s=String(v==null?'':v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  function download(name,text,type){const b=new Blob([text],{type}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);}
  async function loadPayments(){
    const r=await api('admin_payments',{status:$('#pfilter').value}),box=$('#pend');
    if(!r.ok){say('#adm',r.reason||'');return;}
    if(!r.rows.length){box.replaceChildren(el('div','sub','Nothing here.'));return;}
    box.replaceChildren(...r.rows.map(x=>{
      const row=el('div','arow'),main=el('div','grow');
      main.append(el('b',null,x.name),el('small',null,(x.credits||1)+' credit'+((x.credits||1)>1?'s':'')+' \u00b7 '+fmtMoney(x.currency,x.amountCents/100)+' \u00b7 '+x.method+' \u00b7 TID '+x.tid+' \u00b7 '+shortDate(x.created)));
      row.append(main,el('span','chip',x.source),el('span','chip '+x.status,x.status));
      if(x.status==='pending'){
        const a=el('button','sm','Approve'),b=el('button','alt sm','Reject');
        const act=d=>async()=>{const z=await api('admin_decide',{id:x.id,decision:d});say('#adm',z.ok?'Done.':(z.reason||'Failed.'));loadPayments();};
        a.addEventListener('click',act('approve'));b.addEventListener('click',act('reject'));row.append(a,b);
      }
      return row;
    }));
  }
  async function loadUsers(){
    const r=await api('admin_users',{search:$('#usearch').value.trim(),offset:uOff}),box=$('#ulist');
    if(!r.ok){say('#adm',r.reason||'');box.replaceChildren();return;}
    $('#upage').textContent=r.total?(uOff+1)+'-'+(uOff+r.rows.length)+' of '+r.total:'No users';
    $('#uprev').disabled=uOff<=0;$('#unext').disabled=uOff+r.rows.length>=r.total;
    box.replaceChildren(...r.rows.map(x=>{
      const row=el('div','arow'),main=el('div','grow');
      main.append(el('b',null,x.name||'(no name)'),el('small',null,(x.email||'(no email)')+(x.phone?' \u00b7 '+x.phone:'')+(x.verified?'':' \u00b7 not verified')),el('small',null,'Joined '+shortDate(x.created)+' \u00b7 free export '+(x.free_used?'used':'available')));
      row.append(el('span','av',initials(x.name||x.email)),main,el('span','chip '+(x.credits>0?'approved':''),x.credits+' credit'+(x.credits===1?'':'s')));
      const b=el('button','alt sm','Sponsor credits');
      b.addEventListener('click',async()=>{
        const n=Math.max(1,Math.min(1000,Number(prompt('How many export credits to give '+(x.email||x.name||x.id)+'?','1'))||0));
        if(!n)return;
        const z=await api('admin_sponsor',{userId:x.id,credits:n});say('#adm',z.ok?'Sponsored '+n+' credit(s).':(z.reason||'Failed.'));loadUsers();
      });
      row.appendChild(b);
      return row;
    }));
  }
  function atab(t){
    aTab=t;
    document.querySelectorAll('[data-at]').forEach(b=>b.classList.toggle('on',b.dataset.at===t));
    ['pay','usr','db'].forEach(x=>{$('#at-'+x).hidden=x!==t;});
    ({pay:loadPayments,usr:loadUsers,db:()=>{}})[t]();
  }
  document.querySelectorAll('[data-at]').forEach(b=>b.addEventListener('click',()=>{say('#adm','');atab(b.dataset.at);}));
  $('#prefresh').addEventListener('click',loadPayments);$('#pfilter').addEventListener('change',loadPayments);
  $('#pcsv').addEventListener('click',async()=>{
    const r=await api('admin_payments',{status:$('#pfilter').value,limit:500});
    if(!r.ok)return say('#adm',r.reason||'Failed.');
    const head=['date','name','credits','amount','currency','method','tid','status','source','user_id'];
    download('payments.csv',[head.join(',')].concat(r.rows.map(x=>[x.created,x.name,x.credits||1,(x.amountCents/100).toFixed(2),x.currency,x.method,x.tid,x.status,x.source,x.userId].map(csvCell).join(','))).join('\n'),'text/csv');
    say('#adm','Exported '+r.rows.length+' rows.');
  });
  $('#ugo').addEventListener('click',()=>{uOff=0;loadUsers();});
  $('#usearch').addEventListener('keydown',e=>{if(e.key==='Enter'){uOff=0;loadUsers();}});
  $('#uprev').addEventListener('click',()=>{uOff=Math.max(0,uOff-25);loadUsers();});
  $('#unext').addEventListener('click',()=>{uOff+=25;loadUsers();});
  $('#setup').addEventListener('click',async()=>{
    say('#adm','Working...');
    const r=await api('admin_setup');
    say('#adm',r.ok?(r.note+' '+r.log.filter(l=>!l.includes('already')).join(' | ')):(r.reason||'Failed.'));
  });
  async function getExtKey(){
    const box=$('#extkeybox');if(!box)return;
    if(!user){box.textContent='Sign in first to get your extension key.';return;}
    box.textContent='Generating...';
    const r=await api('ext_issue_token');
    if(!r.ok){box.textContent=r.reason||'Could not generate a key. Try again.';return;}
    box.replaceChildren();
    const code=el('code',null,r.token);
    const cp=el('button','alt sm','Copy');
    cp.addEventListener('click',()=>{try{navigator.clipboard.writeText(r.token);cp.textContent='Copied';}catch(e){}});
    box.append(code,cp);
  }
  const extbtn=$('#extkeygo');if(extbtn)extbtn.addEventListener('click',getExtKey);
  async function loadSessions(){
    const box=$('#sessions');if(!account||!user)return;
    try{
      const r=await account.listSessions();
      box.replaceChildren(...r.sessions.map(s=>{
        const row=el('div','arow'),m=el('div','grow');
        m.append(el('b',null,(s.clientName||'Browser')+' on '+(s.osName||'a device')),el('small',null,(s.countryName||'Unknown location')+' \u00b7 '+shortDate(s.$createdAt)+(s.current?' \u00b7 this device':'')));
        row.appendChild(m);
        if(!s.current){const b=el('button','alt sm','Sign out');b.addEventListener('click',async()=>{try{await account.deleteSession({sessionId:s.$id});}catch(e){}loadSessions();});row.appendChild(b);}
        return row;
      }));
    }catch(e){box.replaceChildren(el('div','sub','Could not load your devices.'));}
  }
  $('#sess_refresh').addEventListener('click',loadSessions);
  $('#dl_data').addEventListener('click',async()=>{
    if(!user)return;const pr=await api('my_payments');
    download('chat-printer-my-data.json',JSON.stringify({exported:new Date().toISOString(),profile:{id:user.$id,name:user.name,email:user.email,phone:(user.prefs||{}).phone||'',registered:user.registration,hasPhoto:!!(user.prefs&&user.prefs.avatar)},plan:st,payments:pr.rows||[]},null,2),'application/json');
    say('#data_s','Downloaded.');
  });
  $('#deact').addEventListener('click',async()=>{
    if(!user)return;
    if($('#deact_in').value.trim()!=='DEACTIVATE')return say('#data_s','Type DEACTIVATE to confirm.');
    if(!confirm('Deactivate your account? You will be signed out and cannot sign in again unless support re-enables it.'))return;
    try{await account.updateStatus();}catch(e){return say('#data_s','Could not deactivate: '+((e&&e.message)||'error'));}
    try{await account.deleteSession({sessionId:'current'});}catch(e){}
    needPw=false;await cpRefresh();location.hash='home';
  });
  const onCur=e=>{setCur(e.target.value,true);if(user)account.updatePrefs({prefs:Object.assign({},user.prefs||{},{currency:cur})}).catch(()=>{});};
  Object.keys(CURNAMES).forEach(c=>['curpick','curpick2','pref_cur'].forEach(id=>{const s=document.getElementById(id),o=document.createElement('option');o.value=c;o.textContent=c+' \u00b7 '+CURNAMES[c];s.appendChild(o);}));
  ['curpick','curpick2','pref_cur'].forEach(id=>document.getElementById(id).addEventListener('change',onCur));
  enhancePw();
  async function boot(){
    const q=new URLSearchParams(location.search),uid=q.get('userId'),sec=q.get('secret');
    if(account&&uid&&sec){
      if(q.get('mode')==='reset'){resetCtx={uid,sec};location.hash='account';showPane('paneReset');}
      else{try{await account.createSession({userId:uid,secret:sec});}catch(e){}}
      history.replaceState(null,'',location.pathname+location.hash);
    }
    if(q.get('auth')==='failed'){location.hash='account';amsg('That sign-in did not work. If this email already has an account, sign in with your email and password instead.');history.replaceState(null,'',location.pathname+location.hash);}
    await cpRefresh();
  }
  boot();
  detectCur();
  let sel='';
  const priceOf=(id,c)=>((PRICE_TABLE[c||cur]||PRICE_TABLE.USD)[id]);
  function planCards(box,pay){
    const cell=(...kids)=>{const d=el('div');d.append(...kids);return d;};
    const row=(label,free,paidv)=>{const r=el('div','prow');r.append(el('div',null,label),cell(free),cell(paidv));return r;};
    const freeCell=cell(el('b',null,'Free'),el('div','pp',fmtMoney(cur,0)));freeCell.className='pn';
    const paidCell=cell(el('b',null,'Pay per export'),el('div','pp',fmtMoney(cur,priceOf('paid')||0)+' / export'));paidCell.className='pn';
    const head=el('div','prow head');head.append(el('div',null,'Plan'),freeCell,paidCell);
    box.replaceChildren(
      head,
      row('Exports','1, once per account','One per credit bought'),
      row('Chat length','First '+FREE_PREVIEW_MESSAGES+' messages','Full chat'),
      row('Media (photos/voice/video)',(()=>el('span','pcross','\u2715'))(),(()=>el('span','pcheck','\u2713'))()),
      row('Format','PDF, PNG or HTML','PDF, PNG or HTML')
    );
    const cta=el('div','plans-cta');
    const bFree=el('button','alt','Start free'),bPaid=el('button',null,'Buy a credit');
    bFree.addEventListener('click',()=>go('home','tool'));
    bPaid.addEventListener('click',()=>{
      if(!pay){go('billing');return;}
      sel='paid';$('#paytitle').textContent='1 export credit \u2014 '+fmtMoney(cur,priceOf('paid')||0);
      $('#payamt').textContent='PKR '+PRICE_TABLE.PKR.paid;$('#paynum').textContent=PAYNUM[$('#pmeth').value]||PAY_NUMBER;
      payTab(cur==='PKR'?'local':'card');$('#pay').hidden=false;$('#pay').scrollIntoView({behavior:'smooth'});
    });
    cta.append(el('div','ph'),bFree,bPaid);
    box.appendChild(cta);
  }
  function payTab(t){
    $('#paycard').hidden=t!=='card';$('#paylocal').hidden=t!=='local';
    $('#tabcard').classList.toggle('on',t==='card');$('#tablocal').classList.toggle('on',t==='local');
  }
  $('#tabcard').addEventListener('click',()=>payTab('card'));$('#tablocal').addEventListener('click',()=>payTab('local'));
  $('#pmeth').addEventListener('change',()=>{$('#paynum').textContent=PAYNUM[$('#pmeth').value]||PAY_NUMBER;});
  $('#paycardgo').addEventListener('click',async()=>{
    const s=$('#pcs');
    if(!sel){s.textContent='Choose a plan first.';return;}
    if(!user){s.textContent='Sign in first so the plan goes to your account.';location.hash='account';return;}
    s.textContent='Opening secure checkout...';
    const r=await api('create_checkout',{});
    if(!r.ok){s.textContent=r.reason||'Could not start the payment.';return;}
    location.href=r.url;
  });
  planCards($('#plans'),true);planCards($('#planprev'),false);
  $('#copy').addEventListener('click',()=>{try{navigator.clipboard.writeText(PAYNUM[$('#pmeth').value]||PAY_NUMBER);$('#copy').textContent='Copied';}catch(e){}});
  $('#pwa').addEventListener('click',async()=>{
    const t=$('#ptid').value.trim(),n=$('#pname').value.trim(),ps=$('#ps');
    if(!sel||!t||!n){ps.textContent='Choose a plan, then enter your name and the Transaction ID.';return;}
    if(!user){ps.textContent='Sign in first so we can activate your account.';location.hash='account';return;}
    if(!/^[A-Za-z0-9-]{6,30}$/.test(t)){ps.textContent='Check the Transaction ID (6-30 letters or digits).';return;}
    const r=await api('submit_payment',{method:$('#pmeth').value,tid:t,name:n});
    if(!r.ok){ps.textContent=r.reason||'Could not save the payment. Try again.';return;}
    if(r.activated){ps.textContent='Payment confirmed. 1 export credit added.';cpRefresh();loadPay();return;}
    const msg='Chat Printer payment\n1 export credit (PKR '+PRICE_TABLE.PKR.paid+')\nMethod: '+$('#pmeth').value+'\nTransaction ID: '+t+'\nName: '+n+'\nAccount: '+(user.email||user.$id);
    const a=el('a',null,'Send the proof on WhatsApp to speed up approval');a.href='https://wa.me/'+WA+'?text='+encodeURIComponent(msg);a.target='_blank';a.rel='noopener noreferrer';
    ps.replaceChildren('Payment submitted. We could not match it automatically yet, so it will be checked by hand. ',a);loadPay();
  });
  $('#mail').textContent=SUPPORT_EMAIL;$('#mail').href='mailto:'+SUPPORT_EMAIL;
  $('#wasup').addEventListener('click',()=>window.open('https://wa.me/'+WA+'?text='+encodeURIComponent('Hi, I need help with Chat Printer.'),'_blank','noopener'));
  $('#send').addEventListener('click',()=>{
    const n=$('#cn').value.trim(),e=$('#ce').value.trim(),m=$('#cm').value.trim();
    if(!n||!m||!/^\S+@\S+\.\S+$/.test(e)){$('#cs').textContent='Enter your name, a valid email and a message.';return;}
    location.href='mailto:'+SUPPORT_EMAIL+'?subject='+encodeURIComponent('Chat Printer: '+n)+'&body='+encodeURIComponent(m+'\n\n\u2014 '+n+' ('+e+')');
    $('#cs').textContent='Opening your email app...';
  });
  const views=['home','contact','billing','account','admin'];
  let curView='';
  const rvio=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('show');rvio.unobserve(e.target);setTimeout(()=>e.target.classList.add('done'),1000);}}),{threshold:.12}):null;
  function reveal(){document.querySelectorAll('.rv:not(.show)').forEach(n=>{if(rvio)rvio.observe(n);else n.classList.add('show');});}
  function route(){
    let v=(location.hash||'#home').slice(1);if(!views.includes(v))v='home';
    if(v==='admin'&&!loading&&!(st&&st.is_admin))v='home';
    views.forEach(x=>{$('#'+x).hidden=x!==v;});
    document.querySelectorAll('[data-nav]').forEach(a=>a.classList.toggle('on',a.dataset.nav===v));
    $('#nav').classList.remove('open');$('#burger').setAttribute('aria-expanded','false');
    const changed=v!==curView;curView=v;
    if(pendScroll){const t=document.getElementById(pendScroll);pendScroll=null;if(t)setTimeout(()=>t.scrollIntoView({behavior:'smooth',block:'start'}),40);}
    else if(changed)window.scrollTo(0,0);
    reveal();
  }
  $('#burger').addEventListener('click',()=>{const o=$('#nav').classList.toggle('open');$('#burger').setAttribute('aria-expanded',String(o));});
  document.addEventListener('click',e=>{
    const a=e.target.closest&&e.target.closest('a[data-scroll]');
    if(a){pendScroll=a.dataset.scroll;if((location.hash||'#home')===a.getAttribute('href')){e.preventDefault();route();}}
  });
  $('#cta').addEventListener('click',()=>go('home','tool'));$('#cta2').addEventListener('click',()=>go('billing'));$('#cta3').addEventListener('click',()=>go('home','tool'));
  $('#goplans').addEventListener('click',()=>go('billing'));
  $('#fwa').addEventListener('click',()=>window.open('https://wa.me/'+WA+'?text='+encodeURIComponent('Hi, I need help with Chat Printer.'),'_blank','noopener'));
  window.addEventListener('hashchange',route);route();
  $('#html').addEventListener('click',async()=>{
    const btn=$('#html');btn.disabled=true;busy(true,'Building HTML...');status('Building HTML...');
    try{
      if(cpPreviewLimit)await ensureLogo();
      const list=visible();
      const cssP=fetch('/style.css').then(r=>r.text());
      const root=buildChat([],false,true),full=root.outerHTML,mk='<div class="msgs">',ix=full.indexOf(mk)+mk.length;
      const css=(await cssP)+'body{padding:16px}.msgs{max-height:none !important}';
      const title=($('#title').value||'Chat').replace(/&/g,'&amp;').replace(/</g,'&lt;');
      const parts=[new Blob(['<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>'+css+'</style></head><body><main class="stage">'+full.slice(0,ix)])];
      const box=el('div'),c=newCtx(false,true);let n=0,bytes=0;
      const flush=async()=>{
        if(!box.firstChild)return;
        await Promise.all(c.ready);c.ready.length=0;
        parts.push(new Blob([box.innerHTML]));box.replaceChildren();n=0;bytes=0;await tick();
      };
      for(let i=0;i<list.length;i++){
        const b0=c.bytes;addMsgs(box,[list[i]],c);n++;bytes+=c.bytes-b0;
        if(n>=400||bytes>24*1048576){const p='Building HTML... '+Math.round(i/list.length*100)+'%';status(p);busy(true,p);await flush();}
      }
      await flush();
      parts.push(new Blob([full.slice(ix)+'</main></body></html>']));
      const b=new Blob(parts,{type:'text/html'});
      const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='chat.html';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      await commitOnce();
      status('Done: chat.html ('+(b.size/1048576).toFixed(1)+' MB). Open it in any browser.'+(c.skipped?' '+c.skipped+' very large file(s) were not embedded to keep the file openable.':''));
    }catch(e){status('Could not build HTML: '+e.message);}
    busy(false);btn.disabled=false;
  });

  $('#png').addEventListener('click',async()=>{
    busy(true,'Loading image tools...');
    try{await need('h2c');if(cpPreviewLimit)await ensureLogo();}catch(e){busy(false);status('The PNG library failed to load. Check your connection and reload the page.');return;}
    const list=visible();
    const per=Math.max(5,parseInt($('#per').value,10)||40);
    const parts=Math.ceil(list.length/per);
    const holder=el('div');holder.style.cssText='position:fixed;left:-10000px;top:0;width:480px';
    document.body.appendChild(holder);
    $('#png').disabled=true;
    try{
      for(let i=0;i<parts;i++){
        status('Creating image '+(i+1)+' / '+parts+'...');busy(true,'Creating image '+(i+1)+' of '+parts+'...');
        const node=buildChat(list.slice(i*per,(i+1)*per),true);
        holder.replaceChildren(node);await Promise.all(node._ready);
        const canvas=await html2canvas(node,{scale:2,backgroundColor:null,useCORS:true});
        await new Promise(res=>canvas.toBlob(b=>{
          const a=document.createElement('a');a.href=URL.createObjectURL(b);
          a.download='chat-'+String(i+1).padStart(2,'0')+'.png';a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),4000);res();
        },'image/png'));
        await new Promise(r=>setTimeout(r,350));
      }
      await commitOnce();status('Done: '+parts+' image(s) downloaded.');
    }catch(e){status('Could not create PNG: '+e.message);}
    finally{holder.remove();$('#png').disabled=false;busy(false);}
  });
})();
