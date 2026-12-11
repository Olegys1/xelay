/** Touch devices use the existing full-window test layout. Native fullscreen
 * can be dismissed by their software keyboard and is not evidence of leaving. */
export function teachingTestUsesNativeFullscreen(environment: { maxTouchPoints: number; coarsePointer: boolean }): boolean {
  return environment.maxTouchPoints === 0 && !environment.coarsePointer
}
