/**
 * The command that opens a page: `cmd.exe /c start "" <url>` on Windows, its metacharacters (`& | < > ^`) caret-escaped
 * so cmd.exe hands `start` the whole address; `open` on macOS; `xdg-open` elsewhere.
 */
export function browserCommand(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === 'win32') return ['cmd.exe', ['/c', 'start', '', url.replace(/[\^&|<>]/g, '^$&')]];
  return platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
}
