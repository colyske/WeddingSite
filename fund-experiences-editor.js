(function () {
  const root=document.getElementById("fund-experience-editor");
  if (!root) return;
  const weddingId=new URLSearchParams(location.search).get("id");
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const kinds=[["none","Standard campaign"],["honeymoon","🌍 Honeymoon Map"],["challenge","🏆 Bride vs Groom Challenge"],["mosaic","🧩 Wedding Mosaic"],["bouquet","💐 Sponsor a Flower"],["letters","✉️ Letters to the Couple"],["unlocks","⭐ Wedding Milestone Unlocks"]];
  let campaigns=[], saved=[], photo=null, tiles=null, preview="", current="", busy=false, currency="KES";
  const api=async(action,body)=>{
    const r=await WS.api("/api/weddings?action="+action+"&weddingId="+encodeURIComponent(weddingId),body?{method:"POST",body:JSON.stringify({weddingId,...body})}:{});
    const data=await r.json(); if(!r.ok) throw new Error(data.error||"Could not complete that step."); return data;
  };
  const status=(s,bad=false)=>{const el=root.querySelector("[data-fx-status]");if(el){el.textContent=s;el.style.color=bad?"#922f32":"#34634a";}};
  const input=(label,name,value="",type="text",extra="")=>`<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
  const stop=(v={})=>`<fieldset data-stop><legend>Honeymoon stop</legend>
    ${input("Experience name","label",v.label||"","text",'maxlength="70" placeholder="Dinner in Zanzibar"')}
    ${input("Short description","description",v.description||"","text",'maxlength="120"')}
    <div class="fx-row">${input("Latitude","lat",v.lat??"","number",'step="any" min="-90" max="90"')}${input("Longitude","lng",v.lng??"","number",'step="any" min="-180" max="180"')}</div>
    <button type="button" data-remove-stop>Remove stop</button></fieldset>`;
  function level(v={}) {
    return `<fieldset data-level data-image-path="${esc(v.imagePath||"")}"><legend>Surprise milestone</legend>
      ${input("Target ("+currency+")","target",v.targetMinor?v.targetMinor/100:"","number",'min="0.01" step="0.01"')}
      <label>Secret surprise<textarea name="reveal" maxlength="500" rows="3">${esc(v.reveal||"")}</textarea></label>
      <label>Optional surprise photo<input type="file" data-level-photo accept="image/jpeg,image/png,image/webp"></label>
      ${v.imagePath?"Photo already saved.":""}<button type="button" data-remove-level>Remove milestone</button></fieldset>`;
  }
  function drawConfig(){
    const area=root.querySelector("[data-fx-config]"), kind=root.querySelector("[data-fx-kind]").value;
    const config=saved.find(s=>s.stream_id===current && s.kind===kind)?.config||{};
    photo=null;tiles=null;preview="";root._existing=config;
    if(kind==="honeymoon") area.innerHTML=`<p>Pin experiences on the map. Add a name and coordinates for each stop.</p><div data-stops>${(config.items?.length?config.items:[{}]).map(stop).join("")}</div><button type="button" data-add-stop>Add a stop</button>`;
    else if(kind==="challenge") area.innerHTML=input("First side","side0",config.sides?.[0]||"Bride's side")+input("Second side","side1",config.sides?.[1]||"Groom's side");
    else if(kind==="mosaic") area.innerHTML=`<p>Upload a photo of you together. Each confirmed gift reveals one of 36 pieces.</p><label>Couple photo<input type="file" data-photo accept="image/jpeg,image/png,image/webp"></label><div data-preview></div>${config.tiles?"A mosaic photo is already saved. Choose a new photo to replace it.":""}`;
    else if(kind==="unlocks") area.innerHTML=`<p>Set targets for little surprises. Each message and photo stays private until its target is reached.</p><div data-levels>${(config.levels?.length?config.levels:[{}]).map(level).join("")}</div><button type="button" data-add-level>Add a milestone</button>`;
    else if(kind==="letters") area.innerHTML="<p>Guests write private notes with their gifts. Only the couple can read them from this editor on the wedding day.</p>";
    else if(kind==="bouquet") area.innerHTML="<p>Guests choose a rose, lily, lavender or daisy. Each confirmed contribution adds a flower to the bouquet.</p>";
    else area.innerHTML="<p>Guests can contribute to this campaign as usual.</p>";
  }
  function selectCampaign(){
    current=root.querySelector("[data-fx-campaign]").value;
    const campaign=campaigns.find(c=>c.id===current);
    root.querySelector("[data-fx-goal]").value=campaign?.goal_minor ? campaign.goal_minor/100 : 10000;
    root.querySelector("[data-fx-kind]").value=saved.find(s=>s.stream_id===current)?.kind||"none";drawConfig();
  }
  async function init(){
    root.innerHTML="<p>Loading fundraising experiences…</p>";
    try{
      const d=await api("experiences");campaigns=d.campaigns.filter(c=>c.enabled);saved=d.experiences;currency=d.currency;
      root.innerHTML=`<p>Give an existing campaign a playful guest experience. Create and save a campaign in Wedding fund settings first if needed.</p>
      ${campaigns.length?`<label>Campaign<select data-fx-campaign>${campaigns.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></label>
      <label>Game fundraising target (${esc(currency)})<input type="number" min="1" max="1000000000" step="0.01" data-fx-goal value="10000"></label><label>Experience<select data-fx-kind>${kinds.map(([k,n])=>`<option value="${k}">${n}</option>`).join("")}</select></label><div data-fx-config></div>
      <button type="button" data-fx-save>Save experience</button> <button type="button" data-fx-letters>Open private letters</button><div data-letter-list></div>`:"<p>Save an active campaign first to get started.</p>"}<p role="status" data-fx-status></p>`;
      if(campaigns.length) selectCampaign();
    }catch(e){root.innerHTML="";const p=document.createElement("p");p.textContent=e.message;root.append(p);}
  }
  async function encodePhoto(file){
    if(file.size>15000000) throw new Error("Choose a photo smaller than 15 MB.");
    const bitmap=await createImageBitmap(file), canvas=document.createElement("canvas");
    const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    const url=canvas.toDataURL("image/webp",.82);
    return {url,canvas};
  }
  async function save(){
    if(busy||!current)return;busy=true;const button=root.querySelector("[data-fx-save]");button.disabled=true;
    try{
      const kind=root.querySelector("[data-fx-kind]").value, config={...root._existing};
      const val=n=>root.querySelector(`[name="${n}"]`)?.value||"";
      if(kind==="honeymoon")config.items=[...root.querySelectorAll("[data-stop]")].map(el=>Object.fromEntries(["label","description","lat","lng"].map(n=>[n,el.querySelector(`[name="${n}"]`).value])));
      if(kind==="challenge")config.sides=[val("side0"),val("side1")];
      if(kind==="unlocks"){
        config.levels=[];
        for(const el of root.querySelectorAll("[data-level]")){
          const old={imagePath:el.dataset.imagePath};
          const item={targetMinor:Math.round(Number(el.querySelector('[name="target"]').value)*100),reveal:el.querySelector('[name="reveal"]').value,imagePath:old.imagePath||null};
          const file=el.querySelector("[data-level-photo]").files[0];
          if(file){const encoded=await encodePhoto(file);const d=await api("experience-image",{streamId:current,image:encoded.url.split(",")[1]});item.imagePath=d.imagePath;}
          config.levels.push(item);
        }
      }
        if(photo && kind==="mosaic"){
        status("Preparing 36 private photo tiles…");const paths=[];
        const src=photo.canvas, size=Math.min(src.width,src.height), ox=(src.width-size)/2, oy=(src.height-size)/2;
        for(let start=0;start<36;start+=6){
          const images=[];
          for(let i=start;i<start+6;i++){const cv=document.createElement("canvas");cv.width=cv.height=180;cv.getContext("2d").drawImage(src,ox+(i%6)*size/6,oy+Math.floor(i/6)*size/6,size/6,size/6,0,0,180,180);images.push(cv.toDataURL("image/webp",.85).split(",")[1]);}
          const d=await api("experience-image",{streamId:current,images});paths.push(...d.paths);status("Saved "+paths.length+" of 36 photo tiles…");
        }config.tiles=paths;
      }
      const goal=Number(root.querySelector("[data-fx-goal]").value);
      if(!Number.isFinite(goal)||goal<1||goal>1000000000)throw new Error("Enter a valid fundraising target.");
      await api("experience-save",{streamId:current,kind,config,goalMinor:Math.round(goal*100),currency});
      const campaign=campaigns.find(c=>c.id===current);if(campaign)campaign.goal_minor=Math.round(goal*100);
      saved=saved.filter(s=>s.stream_id!==current);if(kind!=="none")saved.push({stream_id:current,kind,config});
      drawConfig();status("Experience saved. Your guests will see it on the wedding site.");
    }catch(e){status(e.message,true);}finally{busy=false;button.disabled=false;}
  }
  root.addEventListener("change",async e=>{
    if(e.target.matches("[data-fx-campaign]"))selectCampaign();
    if(e.target.matches("[data-fx-kind]")){
      if(e.target.value!=="none" && !saved.some(s=>s.stream_id===current)) root.querySelector("[data-fx-goal]").value=10000;
      drawConfig();
    }
    if(e.target.matches("[data-photo]") && e.target.files[0]){
      try{photo=await encodePhoto(e.target.files[0]);root.querySelector("[data-preview]").innerHTML=`<img src="${photo.url}" alt="Photo preview">`;}
      catch(err){photo=null;status(err.message,true);}
    }
  });
  root.addEventListener("click",async e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.matches("[data-add-level]")){const list=root.querySelector("[data-levels]");if(list.children.length<8)list.insertAdjacentHTML("beforeend",level());else status("You can add up to eight milestones.",true);}
    if(b.matches("[data-remove-level]")){const list=root.querySelector("[data-levels]");if(list.children.length>1)b.closest("[data-level]").remove();}
    if(b.matches("[data-add-stop]")){const list=root.querySelector("[data-stops]");if(list.children.length<8)list.insertAdjacentHTML("beforeend",stop());else status("You can add up to eight stops.",true);}
    if(b.matches("[data-remove-stop]")){const list=root.querySelector("[data-stops]");if(list.children.length>1)b.closest("[data-stop]").remove();}
    if(b.matches("[data-fx-save]"))await save();
    if(b.matches("[data-fx-letters]")){
      const list=root.querySelector("[data-letter-list]");list.textContent="Opening…";
      try{const d=await api("experience-letters");list.innerHTML=d.locked?"✉️ Your letters open on your wedding day.":d.letters.length?d.letters.map(l=>`<blockquote><p>${esc(l.message)}</p><small>From ${esc(l.name)}</small></blockquote>`).join(""):"No confirmed letters yet.";}catch(err){list.textContent=err.message;}
    }
  });
  init();
})();
