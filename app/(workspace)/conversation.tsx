import { getDb } from "@/lib/db";
import { Form } from "./controls";
import { Field, Card, date } from "./shared";
import type { WorkRecord } from "@/lib/generated/prisma/client";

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
      <Card title="Internal comments">
        {write && (
          <Form
            key={comments[0]?.id}
            action="comment"
            id={row.id}
            version={row.version}
            label="Add comment"
          >
            {kind}
            <Field label="Comment" name="body" type="textarea" required />
          </Form>
        )}
        {comments.map((c) => (
          <div key={c.id}>
            <strong>{c.author.displayName}</strong> · {date(c.createdAt)}
            <p>{c.body}</p>
          </div>
        ))}
        {!comments.length && <p>No comments yet.</p>}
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
