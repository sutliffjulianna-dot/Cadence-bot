// Server-side rendering for the state guide pages, so search engines see real per-state content
// (not an empty shell that JavaScript fills in later).
//
// The page data lives in public/guides.html (const guides = {...}, const steps = [...]). We read it from there
// so the browser and the server always show the same numbers.

const SITE = "https://getfilefirm.com";
const SMS_DISPLAY = "+1 (770) 343-3911";

// States whose deadline and fee were checked against the state's own official pages.
// Only these get a "checked" line. Everything else says to confirm on the portal.
const CHECKED_ON = "December 2026";
const CHECKED_ISO = "2026-12-09";
const VERIFIED = new Set([
  "california", "texas", "florida", "new-york", "delaware", "georgia",
  "north-carolina", "illinois", "washington", "colorado", "wyoming",
  "alabama", "alaska", "arizona", "arkansas", "connecticut", "hawaii", "idaho", "indiana", "iowa", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new-hampshire", "new-jersey", "new-mexico", "north-dakota", "ohio", "oklahoma", "oregon", "pennsylvania", "rhode-island", "south-carolina", "south-dakota", "utah", "virginia", "west-virginia", "wisconsin",
]);

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// JSON for a <script type="application/ld+json"> block: keep "<" from closing the tag.
const ldJson = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

function faqFor(st) {
  const taxAnswer = st.taxRate === 0
    ? `${st.name} has no personal state income tax (${st.taxType}). You still owe federal income tax and self-employment tax, and the IRS quarterly due dates still apply.`
    : `${st.name} charges a ${st.taxRate}% state income tax (${st.taxType}). Self-employed owners usually pay it quarterly along with federal estimated tax.`;
  return [
    {
      q: `When is the ${st.name} annual report due?`,
      a: `${st.deadline}. ${st.what}`,
    },
    {
      q: `How much does the ${st.name} annual report cost?`,
      a: `${st.fee}. You pay the state directly on its official portal (${st.portal}).`,
    },
    {
      q: `Where do I file my ${st.name} annual report?`,
      a: `On the official state portal, ${st.portal}: ${st.portalUrl}. FileFirm does not file for you. It texts you before the deadline so you do not miss it.`,
    },
    {
      q: `Does ${st.name} have a state income tax?`,
      a: taxAnswer,
    },
    {
      q: `How can I get a text reminder before my ${st.name} deadline?`,
      a: `Text HELLO to FileFirm at ${SMS_DISPLAY}. FileFirm texts you before your business deadlines so they do not slip.`,
    },
  ];
}

function stepsHtml(steps) {
  return steps.map((s, i) => `
    <li>
      <div class="step-num">${i + 1}</div>
      <div class="step-text"><strong>${esc(s.title)}</strong><span>${esc(s.detail)}</span></div>
    </li>
  `).join("");
}

function gridHtml(data) {
  return Object.entries(data)
    .map(([slug, g]) => `<a class="state-link" data-slug="${esc(slug)}" href="/guides/${esc(slug)}">${esc(g.name)} <span>${esc(g.fee)}</span></a>`)
    .join("");
}

// Replace the contents of the element with this id. A function replacer is used on purpose:
// state text contains "$" (like "$2.65M") which String.replace would otherwise treat as a pattern.
function setEl(html, id, inner) {
  const re = new RegExp(`(<(\\w+)[^>]*\\bid="${id}"[^>]*>)([\\s\\S]*?)(</\\2>)`);
  if (!re.test(html)) throw new Error("guideSeo: element not found: " + id);
  return html.replace(re, (m, open, tag, _old, close) => open + inner + close);
}
function setAttr(html, id, attr, value) {
  const re = new RegExp(`(<a[^>]*\\bid="${id}"[^>]*\\b${attr}=")[^"]*(")`);
  if (!re.test(html)) throw new Error("guideSeo: attribute not found: " + id + "." + attr);
  return html.replace(re, (m, a, b) => a + esc(value) + b);
}

function checkedLine(slug, st) {
  return VERIFIED.has(slug)
    ? `Deadline and fee checked against ${esc(st.portal)} and the state's official pages in ${CHECKED_ON}. Rules change, so confirm on the portal before you pay.`
    : `Always confirm the current deadline and fee on the official portal (${esc(st.portal)}) before you pay.`;
}

function renderState(html, slug, st, data, steps) {
  const url = `${SITE}/guides/${slug}`;
  const faq = faqFor(st);
  let h = html;

  h = h.replace('<div class="guide-card" id="guideCard">', () => '<div class="guide-card visible" id="guideCard" data-prerendered="1">');
  h = setEl(h, "guideTitle", esc(st.name) + " Annual Report Guide");
  h = setEl(h, "guideSubtitle", "Annual report + tax payment guide for " + esc(st.name));
  h = setEl(h, "metaRow", [
    `<span class="meta-pill">📅 ${esc(st.deadline)}</span>`,
    `<span class="meta-pill">💰 ${esc(st.fee)}</span>`,
    `<span class="meta-pill">🏢 ${esc(st.entity)}</span>`,
  ].join(""));
  h = setEl(h, "guideWhat", esc(st.what));
  h = setEl(h, "guideSteps", stepsHtml(steps));
  h = setEl(h, "guideLink", "Go to " + esc(st.portal) + " →");
  h = setAttr(h, "guideLink", "href", st.portalUrl);
  h = setEl(h, "guideTip", `<strong>💡 Pro tip:</strong> ${esc(st.tip)}`);
  h = setEl(h, "taxTitle", esc(st.name) + " State Income Tax");
  h = setEl(h, "taxDesc", st.taxRate === 0
    ? esc(st.name) + " has no personal state income tax. You still owe federal taxes and self-employment tax quarterly."
    : "As a self-employed business owner in " + esc(st.name) + ", you pay both federal and state income tax quarterly. No deductions are applied in these estimates.");
  h = setEl(h, "taxRate", st.taxRate === 0 ? "0%" : esc(st.taxRate) + "%");
  h = setEl(h, "taxRateSub", esc(st.taxType));
  h = setEl(h, "stateTaxLink", "Pay " + esc(st.name) + " Taxes →");
  h = setAttr(h, "stateTaxLink", "href", st.taxPayUrl);
  h = setEl(h, "stateGrid", gridHtml(data));

  // Visible FAQ and the "checked" line, placed right after the guide card.
  const faqHtml = `
<div class="guide-wrap" id="faq" style="margin-top:0">
  <div class="guide-card visible" style="padding:28px">
    <div class="section-title">${esc(st.name)} annual report: common questions</div>
    ${faq.map((f) => `<h3 style="font-size:15px;margin:18px 0 6px">${esc(f.q)}</h3><p style="font-size:14px;color:var(--fg-muted)">${esc(f.a)}</p>`).join("\n    ")}
    <p style="font-size:12.5px;color:var(--fg-subtle);margin-top:22px">${checkedLine(slug, st)}</p>
  </div>
</div>
`;
  h = h.replace("<!-- Tax Calculator -->", () => faqHtml + "\n<!-- Tax Calculator -->");

  const ld = [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "FileFirm", item: SITE + "/" },
        { "@type": "ListItem", position: 2, name: "State guides", item: SITE + "/guides" },
        { "@type": "ListItem", position: 3, name: st.name, item: url },
      ],
    },
  ];
  const ldTags = ld.map((o) => `<script type="application/ld+json">${ldJson(o)}</script>`).join("\n");
  h = h.replace("</head>", () => ldTags + "\n</head>");
  return h;
}

function renderIndex(html, data) {
  let h = setEl(html, "stateGrid", gridHtml(data));
  const ld = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "FileFirm", item: SITE + "/" },
      { "@type": "ListItem", position: 2, name: "State guides", item: SITE + "/guides" },
    ],
  };
  h = h.replace("</head>", () => `<script type="application/ld+json">${ldJson(ld)}</script>\n</head>`);
  return h;
}

module.exports = { renderState, renderIndex, faqFor, VERIFIED, CHECKED_ISO, SITE };
