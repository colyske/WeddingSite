// Shared, daily showcase activity. This module never calls payment services.
import { supabaseRequest, sendJson } from "./supabase.js";
import { showcase, showcaseBids, showcaseFundraising, showcaseExperiences, showcaseExperienceCampaigns, isShowcase } from "./showcase.js";

const actions = new Set(["fundraiser","registry","song_bid","sponsor","sponsor_featured_bid","vip","rsvp","wish"]);
const text = (v,n) => typeof v === "string" ? v.trim().slice(0,n) : "";
const day = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
};
const ids = new Set([...(showcaseFundraising.campaigns||[]), ...showcaseExperienceCampaigns].map(c=>c.id));
const registry = new Set(showcase.registry.map(c=>c.id));
const choices = Object.fromEntries(Object.entries(showcaseExperiences).map(([id,e])=>[id,
  new Set([...(e.config.items||[]).map(x=>x.id), ...(e.config.flowers||[]).map(x=>x.id),
    ...(e.config.sides||[]).map((_,i)=>String(i))])]));
function clean(b) {
  const action=text(b.action,32), refId=text(b.refId,50), choice=text(b.choice,60);
  if (!actions.has(action)) return null;
  const showMyName=b.showMyName !== false, name=text(b.name,100);
  const row={action,refId,choice,showMyName,name:showMyName?name:"",currency:"KES"};
  if (action==="wish") {
    row.message=text(b.message,500);
    return name && row.message ? row : null;
  }
  if (action==="rsvp") {
    if (!name) return null;
    return {...row,name:"",attending:b.attending===true,plusOnes:Math.min(5,Math.max(0,Math.floor(Number(b.plusOnes)||0)))};
  }
  const amountMinor=Number(b.amountMinor);
  if (!name || !Number.isSafeInteger(amountMinor) || amountMinor<100 || amountMinor>1000000000000) return null;
  if (action==="fundraiser" && (!ids.has(refId) || (choices[refId]?.size && !choices[refId].has(choice)))) return null;
  if (action==="registry" && !registry.has(refId)) return null;
  if (action==="sponsor" && refId && (!showcaseFundraising.tiers.some(t=>t.id===refId) || amountMinor < showcaseFundraising.tiers.find(t=>t.id===refId).min_amount_minor)) return null;
  if (action==="sponsor_featured_bid" && !showcaseFundraising.sponsorAuction?.enabled) return null;
  if (action==="vip" && (!showcaseFundraising.vip || refId!==showcaseFundraising.vip.id || amountMinor!==showcaseFundraising.vip.price_minor)) return null;
  if (action==="fundraiser" && refId==="00000000-0000-4000-8000-000000000105") {
    if (!text(b.letter,1000)) return null;
    row.letter=text(b.letter,1000); // Restricted to the demo store; omitted from public responses.
  }
  if (action==="song_bid") {
    row.songTitle=text(b.songTitle,120); row.artist=text(b.artist,120);
    if (!row.songTitle || !row.artist) return null;
  }
  return {...row,amountMinor};
}
export async function handleShowcaseActivity(req,res,clientHash) {
  if (!isShowcase(req.query?.slug || req.body?.slug)) return sendJson(res,404,{error:"Showcase not found."});
  if (req.method==="POST") {
    const activity=clean(req.body||{});
    if (!activity) return sendJson(res,400,{error:"Please check the demo details."});
    const id=await supabaseRequest("/rest/v1/rpc/append_showcase_daily_activity",{service:true,method:"POST",
      body:{p_visitor:clientHash(req,"showcase-daily"),p_activity:activity}});
    if (!id) return sendJson(res,429,{error:"The demo is busy. Please try again later."});
    return sendJson(res,201,{id});
  }
  if (req.method!=="GET") return sendJson(res,405,{error:"Method not allowed."});
  const rows=await supabaseRequest("/rest/v1/showcase_daily_activity?day=eq."+day()+"&select=id,created_at,activity&order=created_at.desc&limit=1000",{service:true});
  // Private RSVP details and letters never leave the submitting browser.
  const activity=(rows||[]).filter(r=>r.activity?.action!=="rsvp").map(r=>({
    id:r.id,createdAt:r.created_at,...Object.fromEntries(Object.entries(r.activity).filter(([key])=>!["letter","plusOnes","attending"].includes(key)))
  }));
  const rsvpCount=(rows||[]).filter(r=>r.activity?.action==="rsvp" && r.activity.attending).reduce((n,r)=>n+1+(r.activity.plusOnes||0),0);
  return sendJson(res,200,{day:day(),activity,rsvpCount});
}
