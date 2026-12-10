import Link from "next/link";
import { ScanText } from "lucide-react";

export function Brand({ href = "/" }: { href?: string }) {
  return <Link href={href} className="brand"><span><ScanText size={21} aria-hidden="true" /></span>DocLens</Link>;
}
