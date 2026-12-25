import { icons } from "lucide-react";
export const find = (name: string) => (icons as any)[name.split("-").map((s) => (s[0]?.toUpperCase() ?? "") + s.slice(1)).join("")];
