import "server-only";
import { hisQuery } from "@/lib/his";
import { RefillError } from "./booking";

/** Runs one statement: on the HOSxP replica or master, on our DB, or inside one of our transactions. */
export type Query = <T>(sql: string, params: unknown[]) => Promise<T[]>;

/** hisQuery, but a failure says that HOSxP (not our DB) could not be read. */
export async function his<T>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    return await hisQuery<T>(sql, params);
  } catch (err) {
    console.error("[refill] HIS query failed", (err as { code?: string } | null)?.code ?? "unknown"); // privacy: code only
    throw new RefillError(502, "his_unavailable", ["อ่านข้อมูลจาก HOSxP ไม่ได้ ลองใหม่อีกครั้ง"]);
  }
}
