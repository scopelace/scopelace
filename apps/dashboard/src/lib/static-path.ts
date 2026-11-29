/** Files a browser fetches as-is (images, styles, scripts, fonts): they take no input and rarely matter for linking or flows. */
const STATIC_FILE = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i;
const STATIC_DIR = /^\/(static|assets|resources|images|img|fonts|css|js|media|public)\//i;

export function isStaticPath(e: { method: string; pathTemplate: string } | undefined): boolean {
  if (!e || e.method !== 'GET') return false;
  const path = e.pathTemplate.split('?')[0]!;
  return STATIC_FILE.test(path) || (STATIC_DIR.test(path) && !path.includes('{'));
}
