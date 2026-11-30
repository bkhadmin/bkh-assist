import "server-only";
import mysql, { type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { RefillError, WRITER_SESSION, tooBroad, type HisWriter } from "./booking";

/**
 * The only place that can write to HOSxP, used only to book refill appointments (booking.ts). Off unless
 * every REFILL_WRITE_ setting below is set. Never used for showing patients' data: that is hisQuery, on the replica.
 *
 * REFILL_WRITE_SERVER_ID must be the master's @@server_id. The live database and this account are replicated, and a
 * replica may accept writes (read_only is OFF on one), so a wrong host would book where nobody sees it. After a
 * failover, the host and the id must both be changed.
 *
 * WRITE_DB is a constant on purpose: it becomes the live database only after the tests and the hospital's approval.
 */
const WRITE_DB = "hosxp_train";
/** The account made for this job; any other account, such as an administrator's, is refused. */
const WRITE_USER = "refill_writer";
const STATEMENT_MS = 8_000;

/** The database appointments are booked in; null = booking is off. */
export function bookingDb(): string | null {
  return ["HOST", "USER", "PASSWORD", "SERVER_ID"].every((k) => process.env[`REFILL_WRITE_${k}`]) ? WRITE_DB : null;
}

/**
 * Runs `work` alone for this plan: the named lock belongs to the session, so an earlier attempt that lost its
 * connection still holds it until the server has really ended (committed or undone) that attempt.
 */
export async function withHisWriter<T>(planId: number, work: (w: HisWriter) => Promise<T>): Promise<T> {
  const unavailable = (why: string) => {
    console.error("[refill] HIS writer unavailable:", why); // a code or a fixed text, never values
    return new RefillError(502, "writer_unavailable", ["ต่อ HOSxP เครื่องหลักเพื่อลงนัดไม่ได้ ลองใหม่อีกครั้ง หรือแจ้งผู้ดูแลระบบ"]);
  };
  const codeOf = (err: unknown) => (err as { code?: string } | null)?.code ?? "unknown";

  const conn = await mysql
    .createConnection({
      host: process.env.REFILL_WRITE_HOST,
      port: Number(process.env.REFILL_WRITE_PORT || 3306),
      user: process.env.REFILL_WRITE_USER,
      password: process.env.REFILL_WRITE_PASSWORD,
      database: WRITE_DB,
      connectTimeout: 5_000,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      multipleStatements: false,
    })
    .catch((err) => {
      throw unavailable(codeOf(err));
    });
  conn.on("error", () => {}); // a dropped connection also fails the running statement, which is handled there

  // Statements without parameters (START TRANSACTION, COMMIT …) are sent as text: not all can be prepared.
  const send = (sql: string, params: unknown[]) =>
    params.length
      ? conn.execute<RowDataPacket[] | ResultSetHeader>({ sql, timeout: STATEMENT_MS }, params as string[])
      : conn.query<RowDataPacket[] | ResultSetHeader>({ sql, timeout: STATEMENT_MS });
  const w: HisWriter = {
    query: async <R>(sql: string, params: unknown[] = []) => (await send(sql, params))[0] as R[],
    run: async (sql, params = []) => ((await send(sql, params))[0] as ResultSetHeader).affectedRows,
  };

  try {
    try {
      for (const sql of WRITER_SESSION) await w.run(sql);
      const [who] = await w.query<{ db: string; account: string; server: number | string }>(
        "SELECT DATABASE() AS db, CURRENT_USER() AS account, @@server_id AS server",
      );
      if (String(who.server) !== process.env.REFILL_WRITE_SERVER_ID?.trim()) throw unavailable("not the configured master (server_id)");
      if (who.db !== WRITE_DB || !who.account.startsWith(`${WRITE_USER}@`)) throw unavailable("wrong database or account");
      const grants = (await w.query<Record<string, string>>("SHOW GRANTS")).map((g) => Object.values(g)[0]);
      if (tooBroad(grants)) throw unavailable("the account has more rights than named tables and functions");
      const [lock] = await w.query<{ ok: number | string | null }>("SELECT GET_LOCK(?, 4) AS ok", [`bkh_refill.${WRITE_DB}.${planId}`]);
      if (Number(lock.ok) !== 1) throw new RefillError(409, "booking_busy", ["กำลังลงนัดของแผนนี้อยู่ รอสักครู่แล้วลองใหม่"]);
    } catch (err) {
      throw err instanceof RefillError ? err : unavailable(codeOf(err));
    }
    return await work(w);
  } finally {
    // closing the session frees the lock and undoes anything not committed; do not wait for a dead server
    await Promise.race([conn.end().catch(() => {}), new Promise((r) => setTimeout(r, 1_000))]);
    conn.destroy();
  }
}
