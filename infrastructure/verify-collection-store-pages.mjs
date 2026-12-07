import { pathToFileURL } from "node:url";

export const storePages = new Map([
  ["/collection/account-deletion", "Удаление аккаунта Collection"],
  ["/collection/driver-data-deletion", "Удаление данных Collection Driver"],
  ["/collection/privacy", "Политика конфиденциальности Collection"],
  ["/collection/support", "Поддержка Collection"],
]);

export async function verifyStorePages(baseUrl) {
  for (const [path, heading] of storePages) {
    // No session or cookies: store reviewers and logged-out users must have access.
    const response = await fetch(new URL(path, baseUrl), {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (response.status !== 200 ||
        !response.headers.get("content-type")?.includes("text/html")) {
      throw new Error(`${path}: expected public HTML with HTTP 200, got ${response.status}`);
    }
    const html = await response.text();
    if (!html.includes(heading)) throw new Error(`${path}: missing required content`);
    console.log(`Store page OK: ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyStorePages(process.argv[2] || "https://release.109.235.118.171.sslip.io");
}
