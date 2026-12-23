/** Changes to the list of the user's reports, kept apart from React so they can be tested. */

/** Marks the running reports among `ids` as completed at `when`. */
export const finishJobs = (jobs, ids, when) =>
  jobs.map((job) => (ids.includes(job.id) && job.state === "running" ? { ...job, state: "done", when, whenKey: undefined } : job));

/** Applies `changes` to the report with this id. */
export const updateJob = (jobs, id, changes) => jobs.map((job) => (job.id === id ? { ...job, ...changes } : job));
