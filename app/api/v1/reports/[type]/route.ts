import { currentMember } from "@/lib/access";
import { getDb } from "@/lib/db";
import { allowed, report, csv, safeCell } from "@/lib/reports";
import { randomUUID } from "node:crypto";
import { InputError } from "@/lib/admin";
import ExcelJS from "exceljs";

export async function GET(request: Request, { params }: RouteContext<"/api/v1/reports/[type]">) {
  const ctx = await currentMember();
  const { type } = await params;
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (
    !ctx ||
    ctx.member.mustChangePassword || ctx.needsMfa ||
    !allowed(ctx.member, type) ||
    (query.format && !allowed(ctx.member, type, "export"))
  )
    return new Response(null, { status: ctx ? 403 : 401 });
  if (query.format && !["xlsx", "csv"].includes(query.format))
    return new Response(null, { status: 400 });
  try {
    if (!query.format)
      return Response.json(
        { data: await report(ctx.member, type, query), meta: { requestId: randomUUID() } },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    const result = await report(ctx.member, type, query, "export");
    const format = query.format === "xlsx" ? "xlsx" : "csv";
    const values = [result.columns, ...result.rows.map((r) => r.cells)];
    let data: BodyInit;
    if (format === "xlsx") {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet(result.title.slice(0, 31));
      sheet.addRows(values.map((row) => row.map(safeCell)));
      sheet.getRow(1).font = { bold: true };
      sheet.columns.forEach((column) => {
        column.width = 24;
      });
      data = new Uint8Array(await book.xlsx.writeBuffer());
    } else data = csv(values);
    await getDb().auditEvent.create({
      data: {
        organizationId: ctx.member.organizationId,
        actorId: ctx.member.id,
        action: "export." + type,
        requestId: randomUUID(),
        outcome: "success",
      },
    });
    return new Response(data, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": "attachment; filename=" + type + "." + format,
        "Content-Type":
          format === "xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv; charset=utf-8",
      },
    });
  } catch (e) {
    if (e instanceof InputError || e instanceof RangeError)
      return new Response("Check the requested reporting period.", { status: 422 });
    throw e;
  }
}
