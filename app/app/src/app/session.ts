import { cookies } from "next/headers";
import { getUserById } from "@/api/truemarkets/store";

export const COOKIE = "tm_uid";

export async function currentUser() {
  const id = (await cookies()).get(COOKIE)?.value;
  return id ? getUserById(id) : undefined;
}
