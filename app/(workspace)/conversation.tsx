import { getDb } from "@/lib/db";
import { commentAction } from "@/lib/collaboration";
import { scope, visible } from "@/lib/records";
import type { Member } from "@/lib/access";
import { Form } from "./controls";
import { Field, Card, date } from "./shared";
import type { WorkRecord } from "@/lib/generated/prisma/client";

export async function inlineNotes(member: Member, records: Pick<WorkRecord, "id" | "kind">[]) {
  const notes = new Map<string, React.ReactNode>();
  if (!records.length) return notes;
  const db = getDb();
  const id = { in: records.map((row) => row.id) };
  const kinds = [...new Set(records.map((row) => row.kind))];
  const [rows, writable] = await Promise.all([
    db.workRecord.findMany({
      where: { ...visible(member, kinds), id },
      select: {
        id: true,
        kind: true,
        fields: true,
        version: true,
        comments: {
          select: { id: true, body: true, createdAt: true, author: { select: { displayName: true } } },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    }),
    db.workRecord.findMany({
      where: { id, OR: kinds.map((kind) => scope(member, kind, commentAction(member, kind))) },
      select: { id: true },
    }),
  ]);
  const canWrite = new Set(writable.map((row) => row.id));
  for (const row of rows) {
    notes.set(
      row.id,
      <RecordNote
        key={row.id}
        row={row}
        latest={row.comments[0]}
        write={canWrite.has(row.id)}
        zone={member.organization.timezone}
      />,
    );
  }
  return notes;
}

function RecordNote({
  row,
  latest,
  write,
  zone,
}: {
  row: Pick<WorkRecord, "id" | "kind" | "version" | "fields">;
  latest?: { id: string; body: string; createdAt: Date; author: { displayName: string } };
  write: boolean;
  zone: string;
}) {
  const { notes, outcome } = row.fields as Record<string, string>;
  return (
    <div className="followup-note">
      {outcome && (
        <p>
          <strong>Outcome</strong> {outcome}
        </p>
      )}
      {latest ? (
        <div>
          <p>{latest.body}</p>
          <small>
            {latest.author.displayName} · {date(latest.createdAt, zone)}
          </small>
        </div>
      ) : notes ? (
        <p>{notes}</p>
      ) : (
        !outcome && <small>No notes yet</small>
      )}
      {write && (
        <details key={latest?.id ?? "new"}>
          <summary>Add note</summary>
          <Form action="comment" id={row.id} version={row.version} label="Save note">
            <input type="hidden" name="kind" value={row.kind} />
            <input type="hidden" name="inlineNote" value="1" />
            <label>
              What happened?
              <textarea name="body" rows={3} maxLength={2000} required />
            </label>
          </Form>
        </details>
      )}
    </div>
  );
}

export async function Conversation({ row, write }: { row: WorkRecord; write: boolean }) {
  const db = getDb();
  const where = { organizationId: row.organizationId, recordId: row.id };
  const [files, comments] = await Promise.all([
    db.attachment.findMany({
      where,
      select: { id: true, filename: true, byteSize: true },
      take: 100,
      orderBy: { createdAt: "desc" },
    }),
    db.comment.findMany({
      where,
      include: { author: { select: { displayName: true } } },
      take: 100,
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const kind = <input type="hidden" name="kind" value={row.kind} />;
  return (
    <div className="grid2">
      <Card title={row.kind === "followups" ? "Follow-up notes" : "Internal comments"}>
        {write && (
          <Form
            key={comments[0]?.id}
            action="comment"
            id={row.id}
            version={row.version}
            label={row.kind === "followups" ? "Save note" : "Add comment"}
          >
            {kind}
            <Field label={row.kind === "followups" ? "What happened?" : "Comment"} name="body" type="textarea" required />
          </Form>
        )}
        {comments.map((c) => (
          <div key={c.id}>
            <strong>{c.author.displayName}</strong> · {date(c.createdAt)}
            <p className="whitespace-pre-line">{c.body}</p>
          </div>
        ))}
        {!comments.length && <p>{row.kind === "followups" ? "No notes yet." : "No comments yet."}</p>}
      </Card>
      <Card title="Attachments">
        {write && (
          <Form
            key={files[0]?.id}
            action="attachment"
            id={row.id}
            version={row.version}
            label="Upload image"
          >
            {kind}
            <label>
              PNG, JPEG or WebP up to 750 KB
              <input name="attachment" type="file" required accept="image/jpeg,image/png,image/webp" />
            </label>
          </Form>
        )}
        {files.map((f) => (
          <a key={f.id} download href={"/api/v1/attachments/" + f.id}>
            {f.filename} · {Math.ceil(f.byteSize / 1024)} KB
          </a>
        ))}
        {!files.length && <p>No images attached.</p>}
      </Card>
    </div>
  );
}
