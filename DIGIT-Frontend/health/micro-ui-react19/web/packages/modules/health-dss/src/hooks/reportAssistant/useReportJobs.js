import { useCallback, useEffect, useRef, useState } from "react";
import { finishJobs, updateJob } from "../../services/reportAssistant/jobs";
import { SAMPLE_JOBS } from "../../services/reportAssistant/mockData";

const RUN_MS = 4000;

const now = () => new Date().toLocaleString("sv").slice(0, 16);

/** The user's reports, kept in memory for now. A running report completes after a few seconds. */
const useReportJobs = () => {
  const [jobs, setJobs] = useState(SAMPLE_JOBS);
  const nextId = useRef(1);

  const running = jobs
    .filter((job) => job.state === "running")
    .map((job) => job.id)
    .join();

  useEffect(() => {
    if (!running) return undefined;
    const ids = running.split(",");
    const timer = setTimeout(() => setJobs((all) => finishJobs(all, ids, now())), RUN_MS);
    return () => clearTimeout(timer);
  }, [running]);

  const add = useCallback((job) => {
    const id = `new-${nextId.current++}`;
    setJobs((all) => [{ id, ...job }, ...all]);
    return id;
  }, []);

  const update = useCallback((id, changes) => setJobs((all) => updateJob(all, id, changes)), []);
  const remove = useCallback((id) => setJobs((all) => all.filter((job) => job.id !== id)), []);

  return { jobs, add, update, remove };
};

export default useReportJobs;
