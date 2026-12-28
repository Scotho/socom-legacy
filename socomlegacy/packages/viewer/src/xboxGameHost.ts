/** Browser adaptation. The Xbox host marks its top document before startup only with Game resources.
 * A presentation hint only. It grants no permissions and is never stored or inferred from a URL. */
export function xboxGameHost(): boolean {
  return (globalThis as { __socomXboxGameHost?: unknown }).__socomXboxGameHost === true;
}
