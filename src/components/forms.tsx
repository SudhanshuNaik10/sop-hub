"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

async function call(url: string, method: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}

function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, run };
}

const Problem = ({ text }: { text: string }) => (text ? <p className="error" role="alert">{text}</p> : null);

export function LoginForm() {
  const router = useRouter();
  const { error, busy, run } = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      await call("/api/auth/login", "POST", { email: form.get("email"), password: form.get("password") });
      router.push("/");
      router.refresh();
    });
  }
  return (
    <form onSubmit={submit} className="card">
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required autoComplete="username" />
      <label htmlFor="password">Password</label>
      <input id="password" name="password" type="password" required autoComplete="current-password" />
      <Problem text={error} />
      <p><button disabled={busy}>Sign in</button></p>
    </form>
  );
}

export function LogoutButton() {
  const router = useRouter();
  return (
    <button className="secondary" onClick={async () => { await call("/api/auth/logout", "POST"); router.push("/login"); router.refresh(); }}>
      Sign out
    </button>
  );
}

type FileRef = { id: string; filename: string };

export function SopEditor(props: {
  companyId: string;
  sop?: { id: string; versionNo: number; title: string; body: string; files: FileRef[] };
}) {
  const { companyId, sop } = props;
  const router = useRouter();
  const { error, busy, run } = useAction();
  const [files, setFiles] = useState<FileRef[]>(sop?.files ?? []);
  const [title, setTitle] = useState(sop?.title ?? "");
  const [body, setBody] = useState(sop?.body ?? "");
  const [changeNote, setChangeNote] = useState("");
  const base = `/api/companies/${companyId}`;

  function upload(file: File) {
    run(async () => {
      const response = await fetch(`${base}/files?filename=${encodeURIComponent(file.name)}`, {
        method: "POST", headers: { "content-type": "application/pdf" }, body: file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Upload failed.");
      setFiles((current) => [...current, data]);
    });
  }

  function save(event: FormEvent) {
    event.preventDefault();
    run(async () => {
      const input = { title, body, changeNote, fileIds: files.map((f) => f.id) };
      const saved = sop
        ? await call(`${base}/sops/${sop.id}`, "PUT", { ...input, baseVersionNo: sop.versionNo })
        : await call(`${base}/sops`, "POST", input);
      router.push(`/c/${companyId}/sops/${saved.id}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="card">
      <label htmlFor="title">Title</label>
      <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
      <label htmlFor="body">Content</label>
      <textarea id="body" value={body} onChange={(e) => setBody(e.target.value)} required />
      <label htmlFor="note">What changed?</label>
      <input id="note" value={changeNote} onChange={(e) => setChangeNote(e.target.value)} maxLength={500} />
      <label htmlFor="pdf">Attach a PDF (max 10 MB)</label>
      <input id="pdf" type="file" accept="application/pdf" disabled={busy}
        onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file); e.target.value = ""; }} />
      {files.map((file) => (
        <div key={file.id} className="row">
          <span>{file.filename}</span>
          <button type="button" className="secondary" onClick={() => setFiles(files.filter((f) => f.id !== file.id))}>
            Remove
          </button>
        </div>
      ))}
      <Problem text={error} />
      <p><button disabled={busy}>{sop ? "Save new version" : "Create draft"}</button></p>
    </form>
  );
}

export function Acknowledge({ companyId, sopId, versionNo }: { companyId: string; sopId: string; versionNo: number }) {
  const router = useRouter();
  const { error, busy, run } = useAction();
  return (
    <div className="card">
      <Problem text={error} />
      <button disabled={busy} onClick={() => run(async () => {
        await call(`/api/companies/${companyId}/sops/${sopId}/acknowledge`, "POST", { versionNo });
        router.refresh();
      })}>I have read and understood version {versionNo}</button>
    </div>
  );
}

export function AdminActions(props: {
  companyId: string; sopId: string; versionNo: number;
  publishedVersionNo: number | null; archived: boolean;
}) {
  const { companyId, sopId, versionNo, publishedVersionNo, archived } = props;
  const router = useRouter();
  const { error, busy, run } = useAction();
  const [requiresAck, setRequiresAck] = useState(true);
  const [reason, setReason] = useState("");
  const base = `/api/companies/${companyId}/sops/${sopId}`;
  const unpublished = publishedVersionNo !== versionNo;

  return (
    <div className="card">
      {(unpublished || archived) && (
        <fieldset>
          <legend>Publish version {versionNo}</legend>
          {publishedVersionNo !== null && unpublished && (
            <>
              <label className="inline">
                <input type="radio" checked={requiresAck} onChange={() => setRequiresAck(true)} /> Staff must acknowledge again
              </label>
              <label className="inline">
                <input type="radio" checked={!requiresAck} onChange={() => setRequiresAck(false)} /> Minor correction (typo, formatting): keep existing acknowledgements
              </label>
              {!requiresAck && (
                <input aria-label="Reason" placeholder="Reason (required, recorded in the audit trail)"
                  value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
              )}
            </>
          )}
          <p><button disabled={busy} onClick={() => run(async () => {
            await call(`${base}/publish`, "POST", { versionNo, requiresAck, reason });
            router.refresh();
          })}>Publish</button></p>
        </fieldset>
      )}
      <Problem text={error} />
      <div className="row">
        {!archived && (
          <button className="secondary" disabled={busy} onClick={() => run(async () => {
            await call(`${base}/archive`, "POST");
            router.refresh();
          })}>Archive</button>
        )}
        <span className="spacer" />
        <button className="danger" disabled={busy} onClick={() => {
          if (!window.confirm("Delete this SOP? It disappears from all lists. Versions and acknowledgements are kept as records.")) return;
          run(async () => {
            await call(base, "DELETE");
            router.push(`/c/${companyId}`);
            router.refresh();
          });
        }}>Delete</button>
      </div>
    </div>
  );
}
