/** The two screens from before, as links, while this app stands beside them. Without one there is no line at all: then this is the only app.
    The administrator sees no reports, so only Report setup is named there. */
export const beside = ({ app, setup }: { app: string; setup: string }, admin: boolean): [string, string][] => [...(app && !admin ? [[app, "Reports as before"] as [string, string]] : []), ...(setup ? [[setup, "Report setup as before"] as [string, string]] : [])];
