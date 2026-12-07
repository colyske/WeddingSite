import { currentShowcase, showcase, showcaseFundraising, showcaseExtras } from "./showcase.js";

// Only the platform-authored fictional sample is reusable editorial content.
const DAY_MS = 24 * 60 * 60 * 1000;
function shiftDate(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function interactiveStarter(setup, { coupleNames = "", weddingDate = "" } = {}) {
  const next = structuredClone(setup);
  next.content = { attire: showcase.attire_notes, travel: showcaseExtras.travel, faq: structuredClone(showcaseExtras.faq) };
  next.registry.forEach((item, index) => {
    const sample = showcase.registry[index];
    if (sample) Object.assign(item, { name: sample.name, category: sample.category, description: sample.description });
  });
  next.tiers.forEach((item, index) => {
    const sample = showcaseFundraising.tiers[index];
    if (sample) Object.assign(item, { name: sample.name, perks: sample.perks });
  });
  if (next.vip) Object.assign(next.vip, {
    title: showcaseFundraising.vip.title, description: showcaseFundraising.vip.description
  });
  next.campaigns.forEach((item, index) => {
    const sample = showcaseFundraising.campaigns[index];
    if (!sample) return;
    Object.assign(item, { name: sample.name, purpose: sample.purpose });
    item.milestones.forEach((milestone, i) => {
      if (sample.milestones[i]) Object.assign(milestone, {
        name: sample.milestones[i].name, description: sample.milestones[i].description
      });
    });
  });
  const couple = String(coupleNames).trim().split(/\s+(?:&|and|\+)\s+/i).filter(Boolean);
  const partnerOne = couple[0] || "Partner one";
  const partnerTwo = couple[1] || "their partner";
  const template = currentShowcase();
  const baseDate = Date.parse(`${template.wedding_date}T00:00:00Z`);
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(weddingDate)
    ? Date.parse(`${weddingDate}T00:00:00Z`) : baseDate;
  const dayShift = Number.isFinite(baseDate) && Number.isFinite(targetDate)
    ? Math.round((targetDate - baseDate) / DAY_MS) : 0;
  return {
    setup: next,
    story: showcase.welcome_story.replaceAll("Amara", partnerOne).replaceAll("Kito", partnerTwo)
      .replace("He stayed anyway.", "They stayed anyway."),
    venues: template.venues.map(item => ({
      name: item.name, kind: item.kind, isMain: item.is_main, eventTime: item.event_time,
      eventDate: shiftDate(item.event_date, dayShift), address: "", description: item.description
    }))
  };
}

