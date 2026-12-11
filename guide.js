(() => {
 const fill=document.getElementById("guide-progress-fill");
 const toc=[...document.querySelectorAll(".guide-toc a")];
 const sections=toc.map(a=>document.querySelector(a.getAttribute("href"))).filter(Boolean);
 const update=()=>{const max=document.documentElement.scrollHeight-innerHeight; if(fill)fill.style.width=(max>0?scrollY/max*100:0)+"%";let current=sections[0];for(const s of sections)if(s.getBoundingClientRect().top<innerHeight*.36)current=s;toc.forEach(a=>{const active=current&&a.hash==="#"+current.id;if(active)a.setAttribute("aria-current","true");else a.removeAttribute("aria-current")})};
 addEventListener("scroll",update,{passive:true});addEventListener("resize",update);update();
 const amount=document.getElementById("guide-demo-amount"),value=document.getElementById("guide-demo-value"),percent=document.getElementById("guide-demo-percent"),meter=document.getElementById("guide-demo-meter");
 const fmt=new Intl.NumberFormat("en-KE");function demo(){if(!amount)return;const n=Number(amount.value),goal=1000000,p=Math.min(100,n/goal*100);value.textContent="KES "+fmt.format(n);percent.textContent=p.toFixed(1)+"% of example goal";meter.style.width=p+"%"}if(amount){amount.addEventListener("input",demo);demo()}
 document.querySelectorAll("[data-guide-check]").forEach(box=>{const key="jow-guide-check-"+box.dataset.guideCheck;try{box.checked=localStorage.getItem(key)==="1";box.addEventListener("change",()=>localStorage.setItem(key,box.checked?"1":"0"))}catch{}});
 document.querySelectorAll("[data-copy]").forEach(btn=>btn.addEventListener("click",async()=>{const status=document.getElementById("guide-copy-status");try{await navigator.clipboard.writeText(btn.dataset.copy);status.textContent="Message copied. Add your wedding link before sending."}catch{status.textContent="Copy is not available in this browser. Select and copy the message manually."}}));
})();