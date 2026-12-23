import { useRef, useState, type DragEvent } from "react";
import { api } from "../api/client";
import type { Microplan, UploadedFile } from "../api/types";
import { Chip, ErrorNote, NotYet, Spinner, useAction, useLoad } from "../components/ui";
import { plural } from "../labels";
import { go } from "../route";
import { RowsPreview } from "./RowsPreview";

const ACCEPT = ".csv,.tsv,.txt,.xlsx";

export function Files({ plan, onChange }: { plan: Microplan; onChange: () => Promise<void> }) {
  const files = useLoad(() => api.files(plan.id), [plan.id]);
  const upload = useAction();
  const reading = useAction();
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  /** A new version of a file already here: the old one stays in the history, its sheets are read again. */
  const replace = async (old: UploadedFile, file: File) => {
    const done = await upload.run(async () => {
      setProgress(`Replacing ${old.original_name} with ${file.name}…`);
      return api.upload(plan.id, file, old.id);
    });
    setProgress(null);
    if (done) setPreview(null);
    await files.reload();
    await onChange();
  };

  const send = async (list: FileList | null) => {
    if (!list?.length) return;
    await upload.run(async () => {
      // The API takes one file per request; send them one after the other.
      for (const [index, file] of Array.from(list).entries()) {
        setProgress(`Uploading ${file.name} (${index + 1} of ${list.length})…`);
        await api.upload(plan.id, file);
      }
    });
    setProgress(null);
    await files.reload();
    await onChange();
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void send(event.dataTransfer.files);
  };

  const current = files.data?.filter((f) => !f.replaced_by_file_id) ?? [];
  const usable = current.filter((f) => f.status === "opened");

  const readFiles = async () => {
    const mapping = await reading.run(() => api.proposeMapping(plan.id));
    if (mapping) {
      await onChange();
      go({ page: "plan", id: plan.id, step: "columns" });
    }
  };

  return (
    <div className="cols">
      <div className="main">
        <h1>Add the files from the field</h1>
        <p className="lead">Excel or CSV, as you got them: merged cells, total rows and odd column names are fine.</p>
        <div
          className={`drop ${over ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <p style={{ fontSize: 19, fontWeight: 600 }}>Drop files here</p>
          <p className="muted small">.xlsx, .csv, .tsv or .txt · one or many</p>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void send(e.target.files)} />
          <button className="s" onClick={() => input.current?.click()} disabled={upload.busy}>
            Choose files
          </button>
        </div>
        <div style={{ marginTop: 16 }}>
          {progress && <Spinner label={progress} />}
          <ErrorNote error={upload.error ?? files.error} />
        </div>

        {current.length > 0 && (
          <div className="stack" style={{ marginTop: 24 }}>
            <h2>{plural(current.length, "file")}</h2>
            {current.map((f) => (
              <FileCard
                key={f.id}
                file={f}
                onPreview={setPreview}
                previewId={preview}
                plan={plan}
                busy={upload.busy}
                onReplace={(file) => replace(f, file)}
              />
            ))}
          </div>
        )}

        <div className="row" style={{ marginTop: 28 }}>
          <button className="b" disabled={!usable.length || reading.busy} onClick={() => void readFiles()}>
            {reading.busy ? "Reading your files…" : "Read my files"}
          </button>
          {reading.busy && (
            <Spinner label="Finding the header, the columns and the categories. With the AI on this can take a little while." />
          )}
        </div>
        <ErrorNote error={reading.error} />
      </div>
      <aside className="side stack">
        <div className="c pad small">
          <strong>Privacy</strong>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            Columns with names or phone numbers are found and their cells are removed before anything is stored as clean
            data or sent to the AI.
          </p>
        </div>
        <NotYet title="Phone photos and PDFs">Only spreadsheet and text files are read today.</NotYet>
      </aside>
    </div>
  );
}

function FileCard({
  file,
  plan,
  previewId,
  onPreview,
  busy,
  onReplace,
}: {
  file: UploadedFile;
  plan: Microplan;
  previewId: string | null;
  onPreview: (id: string | null) => void;
  busy: boolean;
  onReplace: (file: File) => Promise<void>;
}) {
  const failed = file.status === "failed";
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="c pad">
      <div className="row">
        <strong className="grow">{file.original_name}</strong>
        {failed ? <Chip tone="red">Could not open</Chip> : <Chip tone="green">Opened</Chip>}
        {file.duplicate_of_file_id && <Chip tone="amber">Same as a file already here</Chip>}
        <span className="muted small">{(file.size_bytes / 1024).toFixed(1)} KB</span>
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          hidden
          aria-label={`New version of ${file.original_name}`}
          onChange={(e) => {
            const next = e.target.files?.[0];
            e.target.value = ""; // the same file can be chosen again
            if (next) void onReplace(next);
          }}
        />
        <button className="q small" disabled={busy} onClick={() => picker.current?.click()}>
          Replace this file
        </button>
      </div>
      {failed && <p className="note err gap-above">{file.error_message}</p>}
      {file.sheets.map((s) => (
        <div key={s.id} className="gap-above">
          <div className="row small">
            <span className="grow">
              Sheet <strong>{s.sheet_name}</strong>: {plural(s.total_rows, "row")}, {plural(s.total_columns, "column")}
            </span>
            {s.status === "ignored" && <Chip>Left out{s.ignore_reason ? `: ${s.ignore_reason}` : ""}</Chip>}
            {s.status === "used" && <Chip tone="green">In use</Chip>}
            {/* The API leaves out cells that look like personal data, also before the sheet is mapped. */}
            <button className="q" onClick={() => onPreview(previewId === s.id ? null : s.id)}>
              {previewId === s.id ? "Hide rows" : "See rows"}
            </button>
          </div>
          {previewId === s.id && <RowsPreview planId={plan.id} sheetId={s.id} />}
        </div>
      ))}
    </div>
  );
}
