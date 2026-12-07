(()=>{const d=document.getElementById('dash');if(!d)return;
const T={overview:'Overview',profile:'Profile',security:'Password and devices',extension:'Extension key',data:'Your data'};
function go(s){d.querySelectorAll('.sec').forEach(x=>x.classList.toggle('show',x.dataset.sec===s));
d.querySelectorAll('.sn').forEach(b=>{const on=b.dataset.go===s;b.classList.toggle('on',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
document.getElementById('dtitle').textContent=T[s]||''}
d.addEventListener('click',e=>{const b=e.target.closest('[data-go]');if(!b)return;go(b.dataset.go);window.scrollTo({top:0,behavior:'smooth'})});
const nm=document.getElementById('pname2'),hi=document.getElementById('dhello'),fin=document.getElementById('finish');
const hello=()=>{hi.textContent=nm&&nm.textContent?'Signed in as '+nm.textContent:''};
if(nm)new MutationObserver(hello).observe(nm,{childList:true,characterData:true,subtree:true});hello();
if(fin)new MutationObserver(()=>{if(!fin.hidden)go('security')}).observe(fin,{attributes:true,attributeFilter:['hidden']});
})();
