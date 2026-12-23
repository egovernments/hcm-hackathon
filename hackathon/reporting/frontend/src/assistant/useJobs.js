import { useCallback, useEffect, useRef, useState } from "react";
import { SAMPLE_JOBS } from "./mockApi";

const RUN_MS = 4000;

/** The user's reports, kept in memory. A running report completes after a few seconds. */
const useJobs = () => {
  const [jobs, setJobs] = useState(SAMPLE_JOBS);
  const nextId = useRef(1);

  const running = jobs
    .filter((job) => job.state === "running")
    .map((job) => job.id)
    .join();

  useEffect(() => {
    if (!running) return undefined;
    const ids = running.split(",");
    const timer = setTimeout(
      () =>
        setJobs((all) =>
          all.map((job) =>
            ids.includes(job.id) && job.state === "running" ? { ...job, state: "done", when: new Date().toLocaleString("sv").slice(0, 16) } : job,
          ),
        ),
      RUN_MS,
    );
    return () => clearTimeout(timer);
  }, [running]);

  const add = useCallback((job) => {
    const id = `new-${nextId.current++}`;
    setJobs((all) => [{ id, ...job }, ...all]);
  }, []);

  const update = useCallback((id, changes) => setJobs((all) => all.map((job) => (job.id === id ? { ...job, ...changes } : job))), []);
  const remove = useCallback((id) => setJobs((all) => all.filter((job) => job.id !== id)), []);

  return { jobs, add, update, remove };
};

export default useJobs;
