(()=>{const R=document.documentElement;let t=null;try{t=localStorage.getItem('cp-theme')}catch(e){}
if(t!=='dark'&&t!=='light')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
R.setAttribute('data-theme',t);
document.addEventListener('DOMContentLoaded',()=>{const b=document.getElementById('themebtn');if(!b)return;
const sync=()=>{const d=R.getAttribute('data-theme')==='dark';b.setAttribute('aria-pressed',String(d));b.setAttribute('aria-label',d?'Switch to light theme':'Switch to dark theme')};sync();
b.addEventListener('click',()=>{const n=R.getAttribute('data-theme')==='dark'?'light':'dark';R.classList.add('tt');R.setAttribute('data-theme',n);try{localStorage.setItem('cp-theme',n)}catch(e){}sync();setTimeout(()=>R.classList.remove('tt'),350)})})})();
