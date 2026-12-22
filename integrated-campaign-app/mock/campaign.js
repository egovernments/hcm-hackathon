const DAY = 24 * 60 * 60 * 1000;

/**
 * Demo CampaignDetails, in the shape POST /project-factory/v1/project-type/create takes.
 * deliveryRules says how each task is delivered. additionalDetails.integratedCampaign says which tasks
 * the campaign has and which of them each boundary delivers. Dates are relative to `now` so that the
 * demo always has open, upcoming and ended tasks.
 */
export function demoCampaign(now) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const day = (offset) => today + offset * DAY;

  const rule = (id, code, name, group, minAge, maxAge, doses) => ({
    id, code, name, group, beneficiaryType: "INDIVIDUAL", validMinAge: minAge, validMaxAge: maxAge,
    resources: doses.map(({ productVariantId, product }) => ({ productVariantId, name: product })),
    cycles: [{
      id: 1, startDate: day(-9), endDate: day(20), mandatoryWaitSinceLastCycleInDays: null,
      deliveries: [{
        id: 1, deliveryStrategy: "DIRECT", mandatoryWaitSinceLastDeliveryInDays: null,
        doseCriteria: doses.map(({ condition, productVariantId, product, quantity }) => ({
          condition, ProductVariants: [{ productVariantId, name: product, quantity }],
        })),
      }],
    }],
  });

  return {
    tenantId: "demo", hierarchyType: "DEMO", campaignNumber: "CMP-DEMO-0001",
    campaignName: "Child health campaign", projectType: "MR-DN", action: "create",
    startDate: day(-9), endDate: day(20),
    boundaries: [
      { code: "LAKESIDE", name: "Lakeside", type: "District", isRoot: true },
      { code: "LAKESIDE_AMANI", name: "Amani", type: "Village", parent: "LAKESIDE" },
      { code: "LAKESIDE_BARAKA", name: "Baraka", type: "Village", parent: "LAKESIDE" },
      { code: "LAKESIDE_CHANZA", name: "Chanza", type: "Village", parent: "LAKESIDE" },
      { code: "LAKESIDE_DUNGA", name: "Dunga", type: "Village", parent: "LAKESIDE" },
      { code: "LAKESIDE_ELIMU", name: "Elimu", type: "Village", parent: "LAKESIDE" },
    ],
    deliveryRules: [
      rule("demo-type-malaria", "MR-DN", "Seasonal malaria chemoprevention", "MALARIA", 3, 59, [
        { condition: "3<=ageandage<=11", productVariantId: "PVAR-SPAQ-1", product: "SPAQ, 3 to 11 months", quantity: 1 },
        { condition: "12<=ageandage<=59", productVariantId: "PVAR-SPAQ-2", product: "SPAQ, 12 to 59 months", quantity: 1 },
      ]),
      rule("demo-type-polio", "POLIO", "Oral polio vaccine", "POLIO", 0, 59, [
        { condition: "0<=ageandage<=59", productVariantId: "PVAR-OPV", product: "Oral polio vaccine dose", quantity: 1 },
      ]),
      rule("demo-type-vitamin-a", "VITAMIN-A", "Vitamin A supplementation", "NUTRITION", 6, 59, [
        { condition: "6<=ageandage<=11", productVariantId: "PVAR-VITA-100", product: "Vitamin A capsule, 100,000 IU", quantity: 1 },
        { condition: "12<=ageandage<=59", productVariantId: "PVAR-VITA-200", product: "Vitamin A capsule, 200,000 IU", quantity: 1 },
      ]),
    ],
    additionalDetails: {
      integratedCampaign: {
        tasks: [
          { code: "MALARIA", name: "Malaria", projectType: "MR-DN" },
          { code: "POLIO", name: "Polio", projectType: "POLIO", startDate: day(-4), endDate: day(6) },
          { code: "VITAMIN_A", name: "Vitamin A", projectType: "VITAMIN-A" },
        ],
        boundaryTasks: [
          { boundaryCode: "LAKESIDE_AMANI", tasks: [{ code: "MALARIA" }, { code: "POLIO" }] },
          { boundaryCode: "LAKESIDE_BARAKA", tasks: [{ code: "POLIO", startDate: day(-9), endDate: day(-2) }, { code: "VITAMIN_A" }] },
          { boundaryCode: "LAKESIDE_CHANZA", tasks: [{ code: "MALARIA" }, { code: "POLIO" }, { code: "VITAMIN_A" }] },
          { boundaryCode: "LAKESIDE_DUNGA", tasks: [{ code: "MALARIA", startDate: day(-2), endDate: day(10) }] },
          { boundaryCode: "LAKESIDE_ELIMU", tasks: [{ code: "MALARIA", startDate: day(-1), endDate: day(8) }, { code: "VITAMIN_A", startDate: day(5), endDate: day(15) }] },
        ],
      },
    },
  };
}

export const DEMO_USERS = [
  { userName: "worker-a", name: "Asha", boundaries: ["LAKESIDE_AMANI"] },
  { userName: "worker-b", name: "Brian", boundaries: ["LAKESIDE_BARAKA"] },
  { userName: "worker-c", name: "Chipo", boundaries: ["LAKESIDE_CHANZA"] },
  { userName: "worker-d", name: "Daudi", boundaries: ["LAKESIDE_DUNGA"] },
  { userName: "worker-e", name: "Esther", boundaries: ["LAKESIDE_ELIMU"] },
  { userName: "worker-all", name: "Grace", boundaries: ["LAKESIDE_AMANI", "LAKESIDE_BARAKA", "LAKESIDE_CHANZA", "LAKESIDE_DUNGA", "LAKESIDE_ELIMU"] },
  { userName: "worker-ab", name: "Farida", boundaries: ["LAKESIDE_AMANI", "LAKESIDE_BARAKA"] },
];
export const DEMO_PASSWORD = "demo";

/** [head, landmark, [child, gender, age in months]...] registered in every village at start. */
export const DEMO_HOUSEHOLDS = [
  ["Neema Kato", "Blue gate near the well", ["Juma Kato", "MALE", 8], ["Zuri Kato", "FEMALE", 31]],
  ["Peter Moyo", "Behind the primary school", ["Tariro Moyo", "FEMALE", 4], ["Tendai Moyo", "MALE", 74]],
  ["Halima Said", "Next to the market", ["Omar Said", "MALE", 50]],
];
