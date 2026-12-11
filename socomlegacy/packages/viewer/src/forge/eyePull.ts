/**
 * An editor overlay drawn a little nearer the eye than the surface it lies on (a browser adaptation, FG.R2; the Forge's
 * owner, 2026-12-08: "sometimes when I am in surface/collision mode, the red/green surfaces seem to clip depending on the
 * angle and distance of the camera ... fix this for all the surface types too").
 *
 * The collision hull's faces lie on, or a hair off, the world's own faces: a fixed depth bias (`polygonOffset`) is a step
 * of the depth buffer, which grows with distance and at grazing angles past what the bias covers, so the two fought by
 * angle and range. Here each vertex is moved toward the eye by a share of its own distance (`EYE_PULL_SHARE`): the pull
 * grows as the depth buffer's step does. Along the view ray in perspective (the view position scaled), so nothing moves
 * on screen; along the view axis alone in orthographic (where the rays are parallel). The game's own drawing is not
 * touched: only the editor's overlays wear it.
 */
import { cameraProjectionMatrix, float, mix, modelViewMatrix, positionLocal, vec3, vec4 } from 'three/tsl';

/** The share of its distance an overlay's vertex is drawn nearer the eye: 0.3% -- 1.5 cm at 5 m, 30 cm at 100 m. */
export const EYE_PULL_SHARE = 0.003;

/** The clip-space position (a material's `vertexNode`) of a vertex pulled toward the eye by `share` of its distance. */
export function eyePullVertex(share: number = EYE_PULL_SHARE) {
  const view = modelViewMatrix.mul(vec4(positionLocal, 1)).xyz;
  // The projection's [3][3]: 0 in perspective, 1 in orthographic -- there x and y stay as they are.
  const ortho = cameraProjectionMatrix.mul(vec4(0, 0, 0, 1)).w;
  const across = mix(float(1 - share), float(1), ortho);
  const pulled = vec3(view.x.mul(across), view.y.mul(across), view.z.mul(1 - share));
  return cameraProjectionMatrix.mul(vec4(pulled, 1));
}
