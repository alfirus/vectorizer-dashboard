import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";

/** Dashboard's own version (from package.json) for the compat banner. */
export async function GET() {
  try {
    const pkgRaw = await readFile(join(process.cwd(), "package.json"), "utf8");
    const pkg = JSON.parse(pkgRaw) as { version?: string; name?: string };
    return NextResponse.json({ name: pkg.name ?? "vectorizer-dashboard", version: pkg.version ?? "0.0.0" });
  } catch {
    return NextResponse.json({ name: "vectorizer-dashboard", version: "0.0.0" });
  }
}
