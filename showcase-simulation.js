/* Daily public showcase activity. All writes go exclusively to the isolated demo endpoint. */
(function(root){
  "use strict";
  let activity=[], day="", timer=null, request=0, rsvpCount=0;
  const source={fundraiser:"gifts",registry:"registry",song_bid:"songs",sponsor:"sponsors",sponsor_featured_bid:"sponsors",vip:"vip"};
  const labels={fundraiser:"Celebration fund",registry:"Registry gift",song_bid:"Song bid",sponsor:"Sponsor contribution",sponsor_featured_bid:"Sponsor contribution",vip:"VIP seating"};
  const sum=predicate=>activity.filter(predicate).reduce((n,g)=>n+(Number(g.amountMinor)||0),0);
  const gifts=()=>activity.filter(g=>source[g.action]);
  const clone=x=>JSON.parse(JSON.stringify(x));
  async function refresh(slug){
    const token=++request;
    const r=await fetch("/api/guest?action=showcase-activity&slug="+encodeURIComponent(slug),{cache:"no-store"});
    if(!r.ok) throw new Error("Demo activity unavailable");
    const d=await r.json();
    if(token!==request)return false;
    const signature=JSON.stringify([d.day,d.activity]);
    const changed=signature!==JSON.stringify([day,activity]);
    day=d.day;rsvpCount=Number(d.rsvpCount)||0;activity=Array.isArray(d.activity)?d.activity:[];
    return changed;
  }
  async function submit(slug,gift){
    const r=await fetch("/api/guest?action=showcase-activity&slug="+encodeURIComponent(slug),{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...gift,slug})});
    const d=await r.json();
    if(!r.ok)throw new Error(d.error||"Could not save the demo activity.");
    await refresh(slug);
    return d;
  }
  function progress(base){
    if(!base)return base;
    const d=clone(base);
    for(const row of d.sources)row.amount_minor+=sum(g=>source[g.action]===row.key);
    d.raised_minor=d.sources.reduce((n,r)=>n+r.amount_minor,0);
    d.remaining_minor=Math.max(0,d.goal_minor-d.raised_minor);
    d.campaign_raised_minor+=sum(g=>g.action==="fundraiser"&&g.refId===d.campaign_id);
    d.completion_percent=d.goal_minor?Math.round(d.raised_minor/d.goal_minor*1000)/10:0;
    return d;
  }
  function campaigns(rows){
    return rows.map(c=>{
      const delta=sum(g=>g.action==="fundraiser"&&g.refId===c.id), raised=(Number(c.raised_minor)||0)+delta;
      return {...c,raised_minor:raised,milestones:(c.milestones||[]).map(m=>({...m,reached:m.reached||raised>=m.target_minor}))};
    });
  }
  function registry(rows){return rows.map(c=>({...c,amount_raised_minor:(Number(c.amount_raised_minor)||0)+sum(g=>g.action==="registry"&&g.refId===c.id)}));}
  function bids(rows){
    const out=clone(rows);
    for(const g of activity.filter(g=>g.action==="song_bid")){
      const norm=s=>String(s||"").trim().toLowerCase();
      let row=out.find(r=>norm(r.song_title)===norm(g.songTitle)&&norm(r.artist_name)===norm(g.artist));
      if(!row){row={song_title:g.songTitle,artist_name:g.artist,bid_amount_minor:0,bid_count:0};out.push(row);}
      row.bid_amount_minor+=g.amountMinor;row.bid_count=(Number(row.bid_count)||0)+1;
    }
    return out.sort((a,b)=>b.bid_amount_minor-a.bid_amount_minor);
  }
  function ledger(){
    return gifts().map(g=>({contribution_type:labels[g.action],paid_amount_minor:g.amountMinor,currency:"KES",
      guest_display_name:g.showMyName&&g.name?g.name:"Anonymous",created_at:g.createdAt}));
  }
  function experiences(base){
    const out=clone(base||{});
    for(const g of activity.filter(g=>g.action==="fundraiser"&&out[g.refId])){
      const e=out[g.refId];e.amount=(Number(e.amount)||0)+g.amountMinor;e.gifts=(Number(e.gifts)||0)+1;
      if(g.choice){let row=(e.choices||=[]).find(c=>c.id===g.choice);if(!row){row={id:g.choice,amount:0,gifts:0};e.choices.push(row);}row.amount+=g.amountMinor;row.gifts++;}
      if(e.kind==="unlocks")for(const l of e.config.levels||[])if(e.amount>=l.targetMinor){l.unlocked=true;l.reveal||="A special wedding memory awaits.";}
    }
    return out;
  }
  function sponsors(){
    return activity.filter(g=>g.action==="sponsor"||g.action==="sponsor_featured_bid").map(g=>({
      company_name:g.showMyName?g.name:"Anonymous sponsor", amount_minor:g.amountMinor, currency:"KES",
      offer:"",location:"",social_links:{},public_contact:false,in_kind:false
    }));
  }
  function start(slug,onChange){
    clearInterval(timer);
    const check=async()=>{try{if(await refresh(slug))await onChange();}catch(_){}};
    timer=setInterval(check,15000);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)void check();});
  }
  root.WSShowcaseSimulation={refresh,submit,progress,campaigns,registry,bids,ledger,experiences,start,
    sponsors,rsvpCount:()=>rsvpCount,wishes:()=>activity.filter(g=>g.action==="wish").map(g=>({author_name:g.name,message:g.message})),
    seats:id=>activity.filter(g=>g.action==="vip"&&g.refId===id).length};
})(globalThis);
