(function () {
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const land = [
    "M20 45 L44 27 81 20 112 34 132 49 113 60 99 80 82 84 68 70 48 67 38 54Z",
    "M100 82 L123 87 142 111 133 139 116 167 107 144 104 119 95 97Z",
    "M174 48 L190 34 210 40 226 31 248 36 265 28 307 36 332 48 348 65 326 77 306 72 291 85 267 80 253 68 233 72 214 60 194 64Z",
    "M184 68 L213 67 234 86 224 112 207 143 194 133 184 105 175 85Z",
    "M281 94 L298 102 308 118 297 122 288 110Z",
    "M301 124 L327 118 344 128 346 145 328 152 309 144Z",
    "M107 17 L128 12 140 23 126 32 109 28Z"
  ];
  function map(items,c) {
    return `<svg class="fx-map" viewBox="0 0 360 180" role="img" aria-label="Honeymoon destinations map">
      <defs><pattern id="fx-grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#b8d4c6" stroke-width=".6"/></pattern></defs>
      <rect width="360" height="180" rx="8" fill="#e3eee8"/><rect width="360" height="180" fill="url(#fx-grid)"/>
      ${land.map(d => `<path d="${d}" fill="#a7bca5" stroke="#66816c" stroke-width="1"/>`).join("")}
      ${items.map((p,i) => {const x=(p.lng+180),y=(90-p.lat);return `<g ${c.past ? "" : `role="button" tabindex="0" aria-label="Fund ${esc(p.label)}" data-buy="fund" data-ref="${esc(c.id)}" data-label="${esc(c.name)}" data-fx-choice="${esc(p.id)}" data-fx-kind="honeymoon"`}><circle cx="${x}" cy="${y}" r="6" fill="#a2772e" stroke="#fff" stroke-width="1.5"/><text x="${x}" y="${y+2.5}" text-anchor="middle" font-size="7" fill="white">${i+1}</text></g>`;}).join("")}
    </svg>`;
  }
  function flower(color, i=0) {
    return `<svg viewBox="0 0 64 80" class="fx-flower" aria-hidden="true" style="--turn:${(i%5-2)*9}deg"><path d="M32 36 Q25 58 32 77 M29 59 Q12 46 10 53 Q16 66 30 65 M31 65 Q46 49 53 54 Q46 68 32 69" fill="#75966f" stroke="#547a54" stroke-width="2"/>
      ${Array.from({length:7},(_,j)=>`<ellipse cx="32" cy="15" rx="8" ry="13" fill="${color}" transform="rotate(${j*360/7} 32 28)" stroke="#ffffff" stroke-opacity=".4"/>`).join("")}<circle cx="32" cy="28" r="7" fill="#d8a84d"/></svg>`;
  }
  function button(id,label,c) {
    return `<button type="button" class="fx-give" data-buy="fund" data-ref="${esc(c.id)}" data-label="${esc(c.name)}" data-fx-choice="${esc(id)}" data-fx-kind="${esc(c.kind)}">${esc(label)}</button>`;
  }
  function render(e,c,money,past) {
    if (!e) return "";
    const cfg=e.config || {}, choices=e.choices || [], count=id=>choices.find(v=>v.id===id) || {amount:0,gifts:0};
    const campaign={...c,kind:e.kind}, give=(id,label)=>past?"":button(id,label,campaign);
    let html="";
    if(e.kind==="honeymoon") {
      html=map(cfg.items || [],{...c,past}) + `<div class="fx-options">${(cfg.items || []).map((p,i)=>`<div class="fx-option"><span class="fx-number">${i+1}</span><div><strong>${esc(p.label)}</strong><small>${esc(p.description)} · ${money(count(p.id).amount)}</small></div>${give(p.id,"Fund this stop")}</div>`).join("")}</div>`;
    } else if(e.kind==="challenge") {
      const a=count("0").amount,b=count("1").amount,p=a+b?Math.round(a/(a+b)*100):50;
      html=`<div class="fx-race" aria-label="Challenge progress"><i style="width:${p}%"></i></div><div class="fx-sides">${(cfg.sides || []).map((s,i)=>`<div><span class="fx-kicker">${i?"✦ Team two":"✧ Team one"}</span><strong>${esc(s)}</strong><small>${money(count(String(i)).amount)}</small>${give(String(i),"Cheer this side")}</div>`).join("")}</div>`;
    } else if(e.kind==="mosaic") {
      html=`<div class="fx-mosaic" aria-label="Wedding photo mosaic">${Array.from({length:36},(_,i)=>cfg.demoImage && i < e.gifts ? `<span class="fx-demo-tile" style="background-image:url(&quot;${esc(cfg.demoImage)}&quot;);background-position:${(i%6)*20}% ${Math.floor(i/6)*20}%"></span>` : i < e.gifts && e.config.tiles?.[i]? `<img src="${esc(e.config.tiles[i])}" alt="" loading="lazy">`:`<span aria-hidden="true">${i%3===0?"✦":"·"}</span>`).join("")}</div><p class="fx-note">${Math.min(e.gifts,36)} of 36 tiles revealed · Each confirmed gift opens one tile.</p>`+give("","Reveal the next tile");
    } else if(e.kind==="bouquet") {
      const flowers=cfg.flowers || [], arranged=flowers.flatMap(f=>Array.from({length:Math.min(count(f.id).gifts,12)},()=>f));
      html=`<div class="fx-bouquet">${arranged.length?arranged.slice(0,32).map((f,i)=>flower(f.color,i)).join(""):flower("#d3c8b2")}</div><div class="fx-options">${flowers.map((f,i)=>`<div class="fx-option">${flower(f.color,i)}<div><strong>${esc(f.label)}</strong><small>${count(f.id).gifts} gifted</small></div>${give(f.id,"Sponsor a "+f.label)}</div>`).join("")}</div>`;
    } else if(e.kind==="letters") {
      html=`<div class="fx-envelope" aria-hidden="true">✉</div><p class="fx-note">Leave a private note with your gift. The couple can open their letters on the wedding day.</p>`+give("","Write a letter & give");
    } else if(e.kind==="unlocks") {
      html=(cfg.levels || []).map((level,i)=>level.unlocked?`<div class="fx-unlocked"><strong>✦ Milestone ${i+1} unlocked!</strong><p>${esc(level.reveal)}</p>${level.imageUrl?`<img src="${esc(level.imageUrl)}" alt="Unlocked wedding surprise">`:""}</div>`:
        `<div class="fx-locked"><span aria-hidden="true">✦</span><strong>Surprise ${i+1} awaits</strong><small>${money(e.amount)} of ${money(level.targetMinor)} raised</small><div class="fx-race"><i style="width:${Math.min(100,Math.floor(e.amount/level.targetMinor*100))}%"></i></div></div>`).join("")+give("","Help unlock the surprises");
    }
    return `<div class="fx-experience fx-${esc(e.kind)}">${html}</div>`;
  }
  document.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("svg [data-buy]")) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click",{bubbles:true})); } });
  const titles={honeymoon:"Honeymoon Map",challenge:"Bride vs Groom Challenge",mosaic:"Wedding Mosaic",bouquet:"Sponsor a Flower",letters:"Letters to the Couple",unlocks:"Wedding Milestone Unlocks"};
  const prompts={honeymoon:"Choose an adventure to help bring the honeymoon to life.",challenge:"Pick a side and cheer them on with a gift.",mosaic:"Help reveal a beautiful picture, one tile at a time.",bouquet:"Add a flower to the couple’s growing bouquet.",letters:"Send a heartfelt letter for the couple to open on their wedding day.",unlocks:"Help reach the target and reveal a surprise."};
  function spotlight(experiences,campaigns,wedding,open) {
    const section=document.getElementById("daily-experience"), content=document.getElementById("daily-experience-content");
    if(!section || !content) return;
    const entries=campaigns.filter(c=>experiences[c.id] && titles[experiences[c.id].kind]);
    if(!entries.length || wedding.is_past) { section.hidden=true; return; }
    let parts;
    try { parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:wedding.time_zone || "Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(p=>[p.type,p.value])); }
    catch { const d=new Date(); parts={year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()}; }
    const day=Math.floor(Date.UTC(+parts.year,+parts.month-1,+parts.day)/86400000);
    const campaign=entries[((day % entries.length)+entries.length)%entries.length], experience=experiences[campaign.id], kind=experience.kind;
    const cfg=experience.config || {}, art={honeymoon:"🌍",challenge:"🏆",mosaic:"🧩",bouquet:"💐",letters:"💌",unlocks:"⭐"};
    const choices=kind==="honeymoon"?(cfg.items||[]).map(p=>[p.id,"📍",p.label]):
      kind==="challenge"?(cfg.sides||[]).map((s,i)=>[String(i),i?"🎊":"👑",s]):
      kind==="bouquet"?(cfg.flowers||[]).map(f=>[f.id,"🌸",f.label]):[];
    const label={mosaic:"Reveal a tile",letters:"Write a letter & give",unlocks:"Help unlock a surprise"}[kind] || "Contribute";
    const realButton=(id,icon,name)=>`<button type="button" class="fx-live-choice" data-buy="fund" data-ref="${esc(campaign.id)}" data-label="${esc(campaign.name)}" data-fx-choice="${esc(id)}" data-fx-kind="${esc(kind)}"><span aria-hidden="true">${icon}</span>${esc(name)} <b aria-hidden="true">→</b></button>`;
    section.dataset.theme=kind;
    content.innerHTML=`<div class="fx-daily-copy"><div class="fx-daily-badge">✦ Daily wedding spotlight</div><h2>${esc(titles[kind])}</h2><p>${esc(prompts[kind])}</p><button type="button" class="fx-daily-action">See fundraiser progress <span aria-hidden="true">→</span></button><small>New spotlight daily · All experiences in Give &amp; Support.</small></div>
      <div class="fx-play-panel"><div class="fx-play-heading"><span aria-hidden="true">${art[kind]}</span> ${wedding.is_showcase?"Explore the sample":"Choose how to contribute"}</div>
      ${wedding.is_showcase?'<p>Sample wedding · Payments are disabled.</p>':choices.length?`<div class="fx-live-choices">${choices.map(c=>realButton(...c)).join("")}</div>`:
      realButton("",art[kind],label)}
      ${wedding.is_showcase?"":"<small>Continue to secure checkout. Progress updates after payment is confirmed.</small>"}</div>`;
    content.querySelector(".fx-daily-action").addEventListener("click",()=>open(campaign.id));
    section.hidden=false;
  }
  window.WSFundExperiences={render,spotlight};
})();
