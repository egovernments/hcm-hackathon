import { masterData } from "./masterData";
import { inBundledOrder, loadMasterData, MDMS_MODULE } from "./masterDataLoader";

const bundled = { ...masterData };
const reply = (body, ok = true) => jest.fn().mockResolvedValue({ ok, json: () => Promise.resolve(body) });

beforeEach(() => {
  Object.keys(bundled).forEach((k) => { masterData[k] = bundled[k]; });
  window.globalConfigs = { getConfig: (k) => ({ CALENDAR_API_URL: "/campaign-calendar" })[k] };
});

afterAll(() => {
  Object.keys(bundled).forEach((k) => { masterData[k] = bundled[k]; });
  delete window.globalConfigs;
});

describe("master lists: the calendar service (MDMS shape) first, the bundled files when it cannot answer", () => {
  it("asks the calendar service once for every list the site reads", async () => {
    const fetchImpl = reply({ MdmsRes: {} });
    await loadMasterData({ fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/campaign-calendar/v1/mdms/_search");
    const body = JSON.parse(init.body);
    expect(body.MdmsCriteria.tenantId).toBeUndefined();
    expect(body.MdmsCriteria.moduleDetails[0].moduleName).toBe(MDMS_MODULE);
    expect(body.MdmsCriteria.moduleDetails[0].masterDetails.map((m) => m.name)).toEqual(Object.keys(bundled));
  });

  it("uses the lists MDMS gives, in the bundled order, and keeps the bundled file for the others", async () => {
    const languages = [...bundled.Languages].reverse();
    const result = await loadMasterData({ fetchImpl: reply({ MdmsRes: { [MDMS_MODULE]: { Languages: languages } } }) });
    expect(result).toEqual({ source: "mdms", lists: ["Languages"] });
    expect(masterData.Languages.map((l) => l.code)).toEqual(bundled.Languages.map((l) => l.code));
    expect(masterData.Platforms).toBe(bundled.Platforms);
  });

  it("keeps every bundled list when MDMS answers with an error", async () => {
    const result = await loadMasterData({ fetchImpl: reply({}, false) });
    expect(result.source).toBe("bundled");
    expect(masterData.Languages).toBe(bundled.Languages);
  });

  it("keeps every bundled list when MDMS cannot be reached", async () => {
    const result = await loadMasterData({ fetchImpl: jest.fn().mockRejectedValue(new Error("offline")) });
    expect(result.source).toBe("bundled");
    expect(masterData.Countries).toBe(bundled.Countries);
  });

  it("gives up after the time limit and keeps the bundled lists", async () => {
    const never = jest.fn((url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const result = await loadMasterData({ fetchImpl: never, timeoutMs: 20 });
    expect(result.source).toBe("bundled");
    expect(masterData.Stages).toBe(bundled.Stages);
  });

  it("ignores an empty list from MDMS", async () => {
    const result = await loadMasterData({ fetchImpl: reply({ MdmsRes: { [MDMS_MODULE]: { Languages: [] } } }) });
    expect(result.source).toBe("bundled");
    expect(masterData.Languages).toBe(bundled.Languages);
  });

  it("does not call anything without the service address", async () => {
    window.globalConfigs = { getConfig: () => "" };
    const fetchImpl = reply({});
    await loadMasterData({ fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("puts a code MDMS has and the files do not after the known ones", () => {
    const ordered = inBundledOrder([{ code: "zz" }, { code: "fr" }, { code: "en" }], [{ code: "en" }, { code: "fr" }]);
    expect(ordered.map((r) => r.code)).toEqual(["en", "fr", "zz"]);
  });
});
