// The page "About this calendar": what it is for, who sees what, and what the AI reads. It says only what the calendar really does.
const html = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const list = (items) => `<ul>${items.filter(Boolean).map((x) => `<li>${x}</li>`).join("")}</ul>`;

/** `coordinators` are the names of the organisations that look after this calendar. The parts about AI and email show only where those are on. */
export const aboutPage = ({ coordinators, contact, ai, email, hcm }) => `<div class="guide">
<p>One calendar for every health campaign, by district. Organisations add their plans, see where two campaigns meet, and agree what to do before the teams are in the field.</p>
<h2>Who looks after it</h2>
<p>${coordinators.length ? `${html(new Intl.ListFormat("en-GB").format(coordinators))} coordinate${coordinators.length === 1 ? "s" : ""} this calendar. ` : ""}Coordinators can ask for a change of dates, but only the organisation that owns a campaign can move it.${contact ? ` Contact: ${html(contact)}.` : ""}</p>
<h2>Who sees what</h2>
<div class="scroll" tabindex="0"><table><thead><tr><th scope="col">What</th><th scope="col">Who sees it</th></tr></thead><tbody>
<tr><td>A campaign's name, type, dates, districts, status and organisation</td><td>Everyone, also without an account</td></tr>
<tr><td>Microplan link</td><td>Its owner, coordinators, and those who agreed to a merge with it</td></tr>
<tr><td>Email you sign in with</td><td>You and coordinators</td></tr>
<tr><td>Email for alerts</td><td>You. Organisations whose campaigns overlap yours see it only if you allow it</td></tr>
<tr><td>Earlier dates of your campaign, and why they changed</td><td>You and coordinators</td></tr>
<tr><td>Results of your earlier campaigns</td><td>You and coordinators. Others see only sums without names, once three organisations are in them</td></tr>
<tr><td>Lessons from your earlier campaigns: how it went in words, what made it difficult, what worked, and places missed</td><td>Verified organisations, only if you share them, and with your name only if you agree</td></tr>
</tbody></table></div>
<p>Do not add anything that must stay secret. Every campaign you publish is public.</p>
<h2>Who can add campaigns</h2>
<p>Any organisation can join. <strong>Not verified</strong> beside a name means that a coordinator has not yet checked who is behind it.</p>
<h2>What it costs</h2>
<p>Looking, adding campaigns and getting alerts are free.</p>
${ai ? `<h2>What the AI reads</h2>${list([
    "Overlaps are found by fixed rules, not by AI.",
    "<strong>Ask AI:</strong> your question, your last few questions, and the names of districts and campaign types. A name you type is read too.",
    "<strong>Word and PDF plans:</strong> the whole file you upload. Excel and CSV files are read without AI.",
    "<strong>Advice on a merge:</strong> facts about the two campaigns, without the names of campaigns, organisations or people.",
    "The AI only suggests. A person decides and publishes.",
  ])}` : ""}
<h2>Where the campaigns come from</h2>
${list([hcm && "Campaigns marked HCM are read from the health campaign system, and can only be changed there.", "All others are added by the organisation shown.", "You can change or cancel your own campaigns at any time. A cancelled campaign stays visible, crossed out, so that others know.", email && "Every alert email has a link to stop it."])}
<h2>Before you rely on it</h2>
<p>The advice on combining campaigns helps a discussion. It is not medical guidance. Ask a health expert before giving two medicines at one visit.</p>
</div>`;
