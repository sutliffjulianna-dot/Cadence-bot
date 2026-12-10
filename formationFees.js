// State formation (new LLC) facts, each one read from the state's own site. A state that is not listed here
// is still offered (we confirm the exact fee with the member before filing), but no fee is shown for it.
// Keep `checked` and `source` honest: only add a state after reading its official fee page.
const CHECKED = "2026-12-09";
module.exports = {
  georgia: { name: "Georgia", llcFee: "$100 online ($110 by mail)", registeredAgent: "Georgia requires a registered agent with a street address in Georgia.", checked: CHECKED, source: "https://sos.ga.gov/sites/default/files/forms/Filing%20Procedure%20-%20Limited%20Liability%20Company_0.pdf" },
  florida: { name: "Florida", llcFee: "$125 (includes naming your registered agent)", checked: CHECKED, source: "https://form.sunbiz.org/pdf/cr2e047.pdf" },
  texas: { name: "Texas", llcFee: "$300", checked: CHECKED, source: "https://www.sos.texas.gov/business/form-205-instructions" },
  "north-carolina": { name: "North Carolina", llcFee: "$125", checked: CHECKED, source: "https://sosnc.gov/fees" },
  virginia: { name: "Virginia", llcFee: "$100", checked: CHECKED, source: "https://www.scc.virginia.gov/businesses/forms-and-fees/virginia-limited-liability-companies/" },
  alabama: { name: "Alabama", llcFee: "$200 when filed with the Secretary of State", checked: CHECKED, source: "https://www.sos.alabama.gov/sites/default/files/form-files/FeeSchedule.pdf" },
};
