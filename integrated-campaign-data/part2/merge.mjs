// Runs project-factory's own merge on sources.json and writes merged.json, which part 2 of the video shows.
// Only the database and MDMS lookups are answered from the file; sources.json is synthetic hackathon data.
// Usage: NODE_PATH=<folder with esbuild> node merge.mjs   (project-factory needs its node_modules)
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { build } = require("esbuild");
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const server = process.env.PROJECT_FACTORY ?? here("../../health-campaign-services/health-services/project-factory");
const { campaigns, projectTypes } = JSON.parse(readFileSync(here("sources.json"), "utf8"));

const lookups = {
  campaignUtils: "export const searchProjectCampaignResourcData = async ({ campaignNumber }) => ({ responseData: [globalThis.lookup.campaigns[campaignNumber]].filter(Boolean) });",
  onGoingCampaignUpdateUtils: "export const getAllBoundariesFromCampaign = async () => { throw new Error('not needed: no campaign uses includeAllChildren'); };",
  coreApis: "export const searchMDMSDataViaV2Api = async ({ MdmsCriteria }) => ({ mdms: globalThis.lookup.projectTypes.filter((t) => t.code === MdmsCriteria.filters.code).map((data) => ({ data })) }); export const searchBoundaryRelationshipData = async () => { throw new Error('not needed: all campaigns use one hierarchy'); };",
  genericUtils: "export const throwError = (module, status, code, description) => { throw Object.assign(new Error(code), { status, description }); };",
  logger: "export const logger = { info() {}, warn() {}, error() {} };",
};
globalThis.lookup = { campaigns, projectTypes };
const outfile = `${mkdtempSync(`${tmpdir()}/merge-`)}/project-factory.cjs`;
await build({
  stdin: {
    contents: 'export * from "./service/integratedCampaignService"; export * from "./utils/integratedCampaignUtils";',
    resolveDir: `${server}/src/server`,
  },
  bundle: true, outfile, format: "cjs", platform: "node", nodePaths: [`${server}/node_modules`],
  plugins: [{ name: "lookups", setup(b) {
    b.onResolve({ filter: new RegExp(`/(${Object.keys(lookups).join("|")})$`) }, ({ path }) => ({ path: path.split("/").pop(), namespace: "lookup" }));
    b.onLoad({ filter: /.*/, namespace: "lookup" }, ({ path }) => ({ contents: lookups[path] }));
  } }],
});
const pf = require(outfile);

const [nets, polio, smc] = ["674", "675", "683"].map((end) => Object.keys(campaigns).find((n) => n.endsWith(end)));
const request = {
  sourceCampaigns: [polio, nets, smc],
  tasks: [{ code: "POLIO", name: "Polio" }, { code: "Bednet", name: "Bed nets" }, { code: "MR-DN", name: "SMC" }],
};
const tenantId = "kb";
const merge = async (integratedCampaign) => {
  const CampaignDetails = { tenantId, hierarchyType: "ADMIN", campaignName: "Integrated campaign", action: "draft", additionalDetails: { integratedCampaign } };
  await pf.mergeSourceCampaigns({ body: { RequestInfo: { userInfo: { tenantId } }, CampaignDetails } });
  return CampaignDetails;
};
const refusal = (integratedCampaign) => merge(integratedCampaign).then(() => { throw new Error("should be refused"); }, ({ status, description }) => ({ status, description }));

const campaign = await merge(request);
const tasks = pf.resolveBoundaryTasks(campaign, campaign.boundaries);
const parents = new Set(campaign.boundaries.map((b) => b.parent));
const wards = {};
for (const [code, list] of tasks) if (!parents.has(code)) (wards[list.map((t) => t.code).join("+")] ??= []).push(code);
const interventions = Object.fromEntries(Object.entries(wards).map(([key, [first]]) => [key, pf.withIntegratedTasks({}, tasks.get(first)).additionalDetails.interventions]));
campaigns["CMP-POLIO-2"] = { ...campaigns[polio], campaignNumber: "CMP-POLIO-2" };
const { tasks: merged, notes } = campaign.additionalDetails.integratedCampaign;
writeFileSync(here("merged.json"), JSON.stringify({
  request, startDate: campaign.startDate, endDate: campaign.endDate, projectType: campaign.projectType,
  boundaries: campaign.boundaries.length, deliveryRules: campaign.deliveryRules.length, tasks: merged, notes, wards, interventions,
  refusals: {
    sameType: await refusal({ sourceCampaigns: [polio, "CMP-POLIO-2"] }),
    missing: await refusal({ sourceCampaigns: [polio, "CMP-NOT-THERE"] }),
  },
}, null, 1) + "\n");
console.log(Object.entries(wards).map(([k, v]) => `${k}: ${v.length} wards`).join("\n"));
