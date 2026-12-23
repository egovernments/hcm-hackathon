/** The service's words for a person: without the name of the field they are about, or the call that lists the choices. */
export const plainMessage = (message) =>
  String(message || "")
    .replace(/^CampaignDetails\.\w+(\[\d+\])?(?=:| ')[: ]*/, "")
    .replace(/Pick one from GET \S+: /, "Pick one: ");
