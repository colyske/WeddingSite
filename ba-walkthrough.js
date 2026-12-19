(() => {
  "use strict";
  const opener=document.getElementById("ba-walk-open")||document.getElementById("couple-walk-open");
  const couple=opener?.id==="couple-walk-open";
  if(!opener)return;
  const dialog=document.createElement("dialog");
  dialog.className="ba-walk";
  dialog.setAttribute("aria-labelledby","ba-walk-title");
  document.body.append(dialog);
  const weddingSteps=["Quick start","Publish","Identity details","Venues","Guest experience",couple?"Your payouts":"Your Share"];
  const introSteps=["Sign in","Activate links","Share your link"];
  const steps=couple?weddingSteps:[...introSteps,...weddingSteps.slice(0,-1),"Track referrals","Your Share"];
  const initial=()=>({names:"Amina & David",date:"2027-05-15",goal:1200000,venue:"Garden Pavilion",kyc:false,published:false,threshold:0,gifts:[{name:"Family friends",type:"Wedding fund",amount:625450},{name:"Wedding party",type:"Song bid",amount:289280}],share:null,fee:null});
  let state=initial(),step=0,intro=couple?3:0,previous=null;
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const cash=n=>"KSh "+Number(n||0).toLocaleString("en-KE",{maximumFractionDigits:2});
  const total=()=>state.gifts.reduce((a,g)=>a+g.amount,0);
  const button=(label,action,style="primary")=>'<button type="button" class="bw-'+style+'" data-bw="'+action+'">'+label+'</button>';
  function introCard(){
    if(intro===0)return '<p>Start by signing in or creating your own account. Open the Brand Ambassador Dashboard to join the programme.</p><div class="bw-ticket"><span>Your account</span><strong>Brand Ambassador Dashboard</strong><small>Your account keeps your referrals and earnings together.</small></div>';
    if(intro===1)return '<p>In your dashboard, choose Activate &amp; get my links. Add your full name and registered M-Pesa number privately so eligible earnings can be paid to you. You can choose your minimum payout amount in your payout settings; zero means each eligible payment is sent immediately.</p><div class="bw-ticket"><span>Practice dashboard</span><strong>'+(state.activated?"✓ Links activated":"Activate your links") +'</strong><small>This practice does not create an account or collect a phone number.</small></div>'+button(state.activated?"Activated ✓":"Activate demo links","activate","secondary");
    return '<p>Copy your personal sample wedding link or direct sign-up link from the dashboard. Share it with an interested couple and help them enter their details using their own account.</p><div class="bw-ticket"><span>Example referral link</span><code>ladyandgent.joinourwedding.site/?cf=whd8</code><small>The real link in your dashboard tracks your own referrals.</small></div>'+button(state.shared?"Link copied in practice ✓":"Practice copying link","share","secondary")+'<p>Next, see how the couple publishes and how your share grows.</p>';
  }
  function card(){
    if(!couple&&intro<3)return introCard();
    if(!couple&&step===5)return '<p>Open your Brand Ambassador Dashboard to see the weddings linked to your account, confirmed contributions and payout activity. New contributions update your earnings as they are confirmed.</p><div class="bw-ticket"><span>Example referred wedding</span><strong>'+esc(state.names)+'</strong><small>'+cash(total())+' in confirmed contributions</small></div><p>Each confirmed contribution triggers payout processing immediately. You and the couple choose your own minimum payout amounts. With zero selected, each eligible payment is sent as soon as it is confirmed and payout checks pass.</p>';
    switch(step){
      case 0:return '<p>'+(couple?'Enter your names, wedding date and fundraising goal. Your page comes with a story and fundraising features ready to use.':'Help the couple enter just three details. Their ready-made wedding page will include the story and fundraising features.')+'</p><div class="bw-fields"><label>Your names<input id="bw-names" maxlength="80" value="'+esc(state.names)+'"></label><label>Wedding date<input id="bw-date" type="date" value="'+esc(state.date)+'"></label><label>Wedding Fund goal (KES)<input id="bw-goal" type="number" min="1" max="1000000000" value="'+state.goal+'"></label></div>';
      case 1:return '<div class="bw-ticket"><span>Wedding link ready</span><strong>'+esc(state.names)+'</strong><small>'+esc(state.date)+' · '+cash(state.goal)+' goal</small><code>'+esc(state.names.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,45)||"your-wedding")+'.joinourwedding.site</code></div><p>This is an example address. In the real flow, '+(couple?'you sign in and confirm Publish. You can share your link immediately and finish the details later.':'the couple signs in and confirms Publish. They can share their link immediately and finish the details later.')+'</p>';
      case 2:return '<div class="bw-live">✓ Demo wedding published · Link ready to share</div><p>After publishing, the setup guide starts with confirming identity and payout details. '+(couple?'Complete these private details in your account before receiving payouts.':'The couple handles these private details in their own account before receiving payouts. You do not need to collect them.')+'</p><div class="bw-ticket"><span>Private setup · only for the couple</span><strong>'+(state.kyc?"✓ Demo details reviewed":"Identity details to complete")+'</strong><small>No IDs or phone numbers are needed for this walkthrough.</small></div>'+button(state.kyc?"Reviewed ✓":"Mark demo details reviewed","kyc","secondary");
      case 3:return '<p>'+(couple?'Add your ceremony location and time whenever you are ready. You can also do this later in your editor.':'Adding venues is optional for you. The couple can do it themselves, or you can stay and help if you both want to.')+'</p><div class="bw-fields"><label>Venue name<input id="bw-venue" maxlength="80" value="'+esc(state.venue)+'"></label></div><div class="bw-ticket"><span>Wedding day</span><strong>'+esc(state.venue||"Venue to be added")+'</strong><small>'+esc(state.date)+' · 11:00 AM</small></div>';
      case 4:return '<p>Try a guest contribution. Once confirmed, it updates the wedding fund and thank-you list and triggers eligible payouts to the couple and Brand Ambassador immediately.</p><div class="bw-ticket"><span>Wedding Fund</span><strong>'+cash(total())+' / '+cash(state.goal)+'</strong><div class="bw-meter"><i style="width:'+Math.min(100,total()/state.goal*100)+'%"></i></div></div><div class="bw-fields"><label>Contribution type<select id="bw-type"><option>Wedding fund</option><option>Song bid</option><option>Wedding game</option><option>Registry gift</option></select></label><label>Guest name<input id="bw-guest" maxlength="80" value="A happy guest"></label><label>Amount (KES)<input id="bw-amount" type="number" min="1" max="1000000000" value="25000"></label></div>'+button("Simulate contribution","gift","secondary")+'<ul class="bw-gifts">'+state.gifts.map(g=>'<li><span>'+esc(g.name)+' · '+esc(g.type)+'</span><b>'+cash(g.amount)+'</b></li>').join("")+'</ul>';
      case 6:case 5:if(couple)return '<p>Each confirmed guest contribution triggers payout processing. You choose your minimum payout amount. Set it to zero to have each eligible payment sent immediately to your registered number after confirmation. Set a higher amount to combine payments until your chosen amount is reached.</p><div class="bw-ticket"><span>Confirmed contributions</span><strong>'+cash(total())+'</strong><small>Track payout activity and change your payout settings in your dashboard.</small></div><p>You do not have to wait until your wedding day to receive your share.</p><div class="bw-fields"><label>Your minimum payout amount (KES)<select id="bw-threshold"><option value="0">0 — each eligible payment</option><option value="1000">1,000 — send together</option><option value="5000">5,000 — send together</option></select></label></div><p class="bw-live" id="bw-threshold-note" aria-live="polite">Choose zero to receive each eligible payment immediately after confirmation and payout checks.</p>';return '<p>'+(couple?"Follow confirmed contributions and payouts in your dashboard. Choose your registered payout number and set a payout milestone to suit you.":"Brand Ambassadors earn a share of the platform’s fee on eligible contributions from weddings they referred.")+'</p><div class="bw-ticket"><span>Simulated contributions</span><strong>'+cash(total())+'</strong><small>'+(couple?"Payouts go to your selected registered number.":"Your Share")+'</small><strong class="bw-gold">'+(couple?"":(state.share===null?"Unavailable":cash(total()*state.fee*state.share)))+'</strong><small>'+(couple?"Your payout activity":"Example ambassador earnings")+'</small></div><p>Every confirmed guest contribution triggers payout processing for the couple and Brand Ambassador. Eligible amounts are sent immediately to their saved registered numbers once payout checks and the minimum amount are met. There is no need to wait until the wedding day.</p><div class="bw-fields"><label>Your minimum payout amount (KES)<select id="bw-threshold"><option value="0">0 — each eligible payment</option><option value="1000">1,000 — send together</option><option value="5000">5,000 — send together</option></select></label></div><p class="bw-live" id="bw-threshold-note" aria-live="polite">At zero, each eligible payment is sent immediately after confirmation and payout checks.</p>';
    }
  }
  function render(){
    const displayStep=couple?step:(intro<3?intro:step+3);
    dialog.dataset.step=String(displayStep);
    dialog.innerHTML='<div class="bw-shell"><header class="bw-header"><div><span class="bw-kicker">'+(couple?"Couple’s journey · practice":"Brand Ambassador · practice") +'</span><h2 id="ba-walk-title">'+(couple?"Your wedding journey":"Wedding experience")+'</h2></div><button type="button" class="bw-close" data-bw="close" aria-label="Close walkthrough">×</button></header><div class="bw-progress" aria-label="Walkthrough progress">'+steps.map((s,i)=>'<span class="'+(i===displayStep?"current":i<displayStep?"done":"")+'" '+(i===displayStep?'aria-current="step"':"")+'><b>'+(i<displayStep?"✓":i+1)+'</b>'+s+'</span>').join("")+'</div><section class="bw-body"><span class="bw-kicker">Step '+(displayStep+1)+' of '+steps.length+'</span><h3 tabindex="-1" id="bw-step-title">'+steps[displayStep]+'</h3>'+card()+'<p class="bw-error" role="status"></p></section><footer class="bw-footer">'+(displayStep?button("Back","back","secondary"):button("Reset","reset","secondary"))+'<div>'+ (displayStep>0?button("Restart","reset","quiet"):"") +button(!couple&&intro<3?"Continue":step===0?"Review & publish":step===1?"Publish demo wedding":step===(couple?5:6)?"Finish":"Continue","next")+'</div></footer></div>';
    if(el("bw-threshold"))el("bw-threshold").value=String(state.threshold);
  }
  const el=id=>dialog.querySelector("#"+id);
  dialog.addEventListener("change",event=>{if(event.target.id!=="bw-threshold")return;state.threshold=Number(event.target.value);el("bw-threshold-note").textContent=state.threshold===0?"At zero, each eligible payment is sent immediately after confirmation and payout checks.":"Eligible payments are combined until they reach "+cash(state.threshold)+", then sent to you as one transaction to help reduce transaction costs.";});
  function error(message){dialog.querySelector(".bw-error").textContent=message;}
  function saveStart(){
    const names=el("bw-names").value.trim(),date=el("bw-date").value,goal=Number(el("bw-goal").value);
    if(!names||!date||!Number.isFinite(goal)||goal<1||goal>1e9){error("Enter names, a date and a positive goal.");return false;}
    Object.assign(state,{names,date,goal});return true;
  }
  async function rate(){
    try{
      const r=await fetch("/api/referrals?action=public-rate");const p=await r.json();
      if(r.ok&&p.enabled&&Number.isInteger(p.platform_fee_basis_points)&&Number.isInteger(p.ambassador_share_basis_points)){
        state.fee=p.platform_fee_basis_points/10000;state.share=p.ambassador_share_basis_points/10000;
        if(dialog.open&&step===(couple?5:6))render();
      }
    }catch(_){}
  }
  function focusStep(){render();dialog.querySelector("#bw-step-title").focus({preventScroll:true});}
  opener.addEventListener("click",()=>{previous=document.activeElement;state=initial();step=0;intro=couple?3:0;render();dialog.showModal();dialog.querySelector("#bw-step-title").focus();void rate();});
  dialog.addEventListener("close",()=>{previous?.focus();});
  dialog.addEventListener("click",event=>{
    const action=event.target.closest("[data-bw]")?.dataset.bw;if(!action)return;
    if(action==="close"){dialog.close();return;}
    if(action==="reset"){const rates={fee:state.fee,share:state.share};state={...initial(),...rates};step=0;intro=couple?3:0;focusStep();return;}
    if(action==="activate"){state.activated=true;render();return;}
    if(action==="share"){state.shared=true;render();return;}
    if(action==="back"){if(!couple&&intro<3){intro=Math.max(0,intro-1);focusStep();return;}if(!couple&&step===0){intro=2;focusStep();return;}if(step===0&&!saveStart())return;if(step===3)state.venue=el("bw-venue").value;step=Math.max(0,step-1);focusStep();return;}
    if(action==="kyc"){state.kyc=true;render();return;}
    if(action==="gift"){
      const amount=Number(el("bw-amount").value),name=el("bw-guest").value.trim(),type=el("bw-type").value;
      if(!name||!Number.isFinite(amount)||amount<1||amount>1e9){error("Enter a guest name and an amount of at least KSh 1.");return;}
      state.gifts.unshift({amount,name,type});render();dialog.querySelector(".bw-meter")?.classList.add("bw-just-gifted");dialog.querySelector("#bw-step-title").focus({preventScroll:true});return;
    }
    if(action==="next"){if(!couple&&intro<3){if(intro===1&&!state.activated){error("Activate the demo links to continue.");return;}if(intro===2&&!state.shared){error("Try copying the example link first.");return;}intro++;focusStep();return;}
      if(step===0&&!saveStart())return;
      if(step===1)state.published=true;
      if(step===3)state.venue=el("bw-venue").value.trim();
      if(step===(couple?5:6)){dialog.close();return;}
      step++;focusStep();
    }
  });
})();
