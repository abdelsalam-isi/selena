// TEST STUB — NOT part of the candidate. Copied from the W39
// verify-tree stub (logic-equivalent to real src/lib/utils.ts: cn()
// merges class names via clsx + tailwind-merge).
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
