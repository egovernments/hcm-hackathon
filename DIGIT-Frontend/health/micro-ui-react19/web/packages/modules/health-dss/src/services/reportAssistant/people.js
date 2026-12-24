/** Colleagues, found in HCM's employee service. Only their user ids are kept. */
export const findUsers = async (tenantId, codes) => {
  const path = window.globalConfigs?.getConfig("HRMS_CONTEXT_PATH") || "health-hrms";
  const { Employees = [] } = await window.Digit.CustomService.getResponse({
    url: `/${path}/employees/_search`,
    params: { tenantId, codes: codes.join(",") },
    body: {},
  });
  return Employees.map((employee) => employee.user?.userServiceUuid || employee.user?.uuid).filter(Boolean);
};
