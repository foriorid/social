// The commit this deployment runs; the open app compares it with its own build to offer a reload.
export const dynamic = "force-dynamic";
export const GET = () => Response.json({ sha: process.env.VERCEL_GIT_COMMIT_SHA ?? "" }, { headers: { "Cache-Control": "no-store" } });
