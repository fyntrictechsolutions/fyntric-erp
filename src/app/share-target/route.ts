import { NextResponse } from "next/server";

/**
 * Shares to the installed app are normally caught by the service worker (public/sw.js). If one reaches
 * the server (the worker wasn't running yet), send the person to the save page, which explains what to do.
 */
export function POST(req: Request) {
  return NextResponse.redirect(new URL("/projects/shared?error=missed", req.url), 303);
}

export function GET(req: Request) {
  return NextResponse.redirect(new URL("/projects/shared", req.url), 303);
}
