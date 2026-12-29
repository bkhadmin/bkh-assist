import { auth } from "@/auth";
import { assistQuery } from "@/lib/assist";
import { all, build, mergeRights, none, type Action, type MenuKey, type Rights, type Row } from "@/lib/access-rules";

export * from "@/lib/access-rules";

/** Rights of the signed-in user, read from the DB every time. Admins (and the super user) have everything. */
export async function myRights(): Promise<Rights> {
  const session = await auth();
  if (session?.user.role === "admin") return build(all);
  const userId = session?.user.userId;
  if (!userId) return build(none);
  const rows = await assistQuery<Row>(
    `SELECT a.menu, a.can_view, a.can_add, a.can_edit, a.user_id IS NOT NULL AS personal
     FROM users u JOIN menu_access a
       ON a.user_id = u.id
       OR a.position = u.job_position
       OR a.position IN (SELECT o->>'job_position' FROM jsonb_array_elements(u.organizations) o)
     WHERE u.id = $1 AND u.is_approve`,
    [userId],
  );
  return mergeRights(rows);
}

/** For server actions: throws unless the signed-in user may do `action` on `menu`. */
export async function requireMenu(menu: MenuKey, action: Action) {
  if (!(await myRights())[menu][action]) throw new Error("forbidden");
}
