(() => {
  const section = document.getElementById("updates"), list = document.getElementById("wedding-updates-list");
  const nav = document.getElementById("updates-nav-item"); if (!section || !list) return;
  const esc = v => String(v ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const anchors = {fund:"#campaigns",registry:"#registry",songs:"#bids",sponsors:"#sponsors",vip:"#vip-section",rsvp:"#rsvp",details:"#venues"};
  const labels = {announcement:"Announcement",fundraising:"Fundraising",schedule:"Schedule",reminder:"Reminder",thank_you:"Thank-you",other:"Wedding news"};
  const actionLabels = {fund:"Visit the Wedding Fund",registry:"View the Gift Registry",songs:"Explore Song Requests",sponsors:"See Sponsorship Options",vip:"Explore VIP Seating",rsvp:"Let us know you’re coming",details:"View Wedding Details"};
  const dateLabel = v => {const d=new Date(v);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("en-KE",{day:"numeric",month:"long",year:"numeric"}).format(d);};
  async function load() {
    const slug=window.WSCurrentWeddingSlug||window.WSSite?.currentSlug?.(); if(!slug||slug==="private-preview") return;
    try {
      const res=await fetch(`/api/guest?action=updates&slug=${encodeURIComponent(slug)}`); if(!res.ok)return;
      const {updates=[]}=await res.json(); if(!updates.length)return;
      list.innerHTML=updates.map(u=>{
        const action=anchors[u.action_key], date=dateLabel(u.published_at);
        const url=`${location.origin}${location.pathname}#update-${encodeURIComponent(u.id)}`;
        return `<article class="wedding-update${u.is_pinned?" is-pinned":""}" id="update-${esc(u.id)}">
          <div class="wedding-update-meta"><span>${esc(labels[u.category]||"Wedding news")}${u.is_pinned?" · Featured":""}</span>${date?`<time datetime="${esc(u.published_at)}">${esc(date)}</time>`:""}</div>
          <h3>${esc(u.title)}</h3><p>${esc(u.body)}</p><div class="wedding-update-actions">${action?`<a class="wedding-update-link" href="${action}">${esc(actionLabels[u.action_key])} →</a>`:""}
          <button type="button" class="wedding-update-share" data-share-url="${esc(url)}">Share update</button></div></article>`;
      }).join("");
      section.hidden=false;if(nav)nav.hidden=false;document.dispatchEvent(new CustomEvent("ws:sections-ordered"));
    } catch(e){console.warn("Wedding updates are unavailable.",e);}
  }
  list.addEventListener("click",async e=>{
    const b=e.target.closest("[data-share-url]");if(!b)return;
    try{if(navigator.share)await navigator.share({title:b.closest(".wedding-update")?.querySelector("h3")?.textContent||"Wedding update",url:b.dataset.shareUrl});else{await navigator.clipboard.writeText(b.dataset.shareUrl);b.textContent="Link copied";}}catch(_){}
  });
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",load,{once:true});else load();
})();
